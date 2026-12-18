import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, mkdir, realpath, rm } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { migratePluginRelease } from '../src/plugin-migration.mjs';
import { parseOptions } from '../src/options.mjs';

const logId = 'migration-unit-log';
const revision = 'a'.repeat(64);
const confirmation = 'c'.repeat(64);
const source = {
  kind: 'market',
  source_url: 'https://market.test/release.json',
  release_id: 'demo',
  version: '1.0.0',
  manifest_sha256: revision,
};
const plan = (overrides = {}) => ({
  source: { ...source },
  id: 'demo',
  version: '1.0.0',
  revision,
  sources: [
    { kind: 'installation', id: 'old', revision, enabled: false },
    { kind: 'component', id: 'old.server', component_kind: 'server', revision, enabled: true },
  ],
  configurations: [
    { id: 'old.server', kind: 'server', revision: null },
    { id: 'old.browser', kind: 'browser', revision: 'configuration-v1' },
  ],
  enabled: false,
  plan_digest: confirmation,
  issues: [],
  ...overrides,
});
const job = (status = 'queued', overrides = {}) => ({
  id: 'migration-job', operation: 'installation.migrate', status, result: null, ...overrides,
});
const reply = (data, status = 200, responseLogId = logId) => new Response(
  JSON.stringify({ log_id: responseLogId, data }),
  { status, headers: { 'x-deviceforge-log-id': responseLogId } },
);
function fixture(handler, context = {}) {
  const calls = [];
  return {
    calls,
    context: {
      environment: {},
      pollIntervalMs: 1,
      ...context,
      async transport(url, init) {
        const call = {
          path: url.pathname, search: url.search, method: init.method ?? 'GET',
          body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
        };
        calls.push(call);
        return handler(call, init, url);
      },
    },
  };
}

test('迁移默认只预检并返回完整快照、配置和日志，不提交任务', async () => {
  const stages = [], printed = [];
  const current = plan({ issues: [{ code: 'needs_configuration', message: '需要配置', required: true }] });
  const mock = fixture((call) => {
    assert.equal(call.path, '/api/v2/plugin-installations/migration-plan');
    assert.deepEqual(call.body, { source });
    return reply(current);
  });
  const result = await migratePluginRelease({ source }, {
    ...mock.context, onStage: (event) => stages.push(event), onPlan: (value) => printed.push(value),
  });
  assert.deepEqual(result, { plan: current, logId });
  assert.equal(result.job, undefined);
  assert.equal(mock.calls.length, 1);
  assert.deepEqual(printed, [{ plan: current, logId }]);
  assert.ok(!stages.some((event) => ['submit', 'complete'].includes(event.phase)));
});

test('显式摘要确认先重新预检，再提交原样完整计划并等待同一个迁移任务', async () => {
  const seen = [], saved = [], stages = [];
  const current = plan({ issues: [{ code: 'notice', message: '提示', required: false }] });
  const mock = fixture((call) => {
    if (call.path.endsWith('/migration-plan')) return reply(current, 200, 'preflight-log');
    if (call.path.endsWith('/migrate')) {
      assert.deepEqual(seen, ['preflight-log']);
      assert.deepEqual(call.body, { plan: current, confirmed: true });
      return reply(job(), 202);
    }
    assert.equal(saved[0], 'migration-job');
    if (call.path.endsWith('/events')) return reply([]);
    return reply(job('succeeded'));
  });
  const result = await migratePluginRelease({ source, confirm: confirmation }, {
    ...mock.context,
    onPlan: ({ logId: currentLogId }) => seen.push(currentLogId),
    onSubmitted: ({ data }) => saved.push(data.id),
    onProgress: ({ jobId, logId: currentLogId }) => {
      assert.equal(jobId, 'migration-job');
      assert.equal(currentLogId, logId);
    },
    onStage: (event) => stages.push(event),
  });
  assert.equal(result.job.status, 'succeeded');
  assert.equal(result.logId, logId);
  assert.deepEqual(result.plan, current);
  assert.deepEqual(mock.calls.map(({ method, path }) => `${method} ${path}`), [
    'POST /api/v2/plugin-installations/migration-plan',
    'POST /api/v2/plugin-installations/migrate',
    'GET /api/v2/jobs/migration-job/events',
    'GET /api/v2/jobs/migration-job',
  ]);
  assert.ok(stages.some((event) => event.phase === 'submit'));
  assert.ok(stages.some((event) => event.phase === 'complete'));
});

test('计划变化时先展示新快照再拒绝，传入旧计划不能绕过本轮预检', async () => {
  let current = plan();
  const printed = [];
  const mock = fixture(() => reply(current), {
    onPlan: ({ plan: snapshot }) => printed.push(snapshot.plan_digest),
  });
  const preview = await migratePluginRelease({ source }, mock.context);
  current = plan({ plan_digest: 'd'.repeat(64), enabled: true, configurations: [] });
  await assert.rejects(migratePluginRelease({
    source, confirm: preview.plan.plan_digest, plan: preview.plan,
  }, mock.context), /计划已变化.*未提交/);
  assert.deepEqual(printed, [confirmation, 'd'.repeat(64)]);
  assert.ok(mock.calls.every((call) => call.path.endsWith('/migration-plan')));
});

test('确认匹配但有必需问题时不提交，计划回调不可修改实际提交快照', async () => {
  const mock = fixture((call) => call.path.endsWith('/migration-plan')
    ? reply(plan({ issues: [{ code: 'blocked', message: '阻断', required: true }] }))
    : assert.fail('不应提交'));
  await assert.rejects(migratePluginRelease({ source, confirm: confirmation }, {
    ...mock.context,
    onPlan: ({ plan: shown }) => { shown.issues = []; },
  }), /必需问题.*未提交/);
  assert.equal(mock.calls.length, 1);
  const good = fixture((call) => {
    if (call.path.endsWith('/migration-plan')) return reply(plan());
    assert.equal(call.body.plan.enabled, false);
    assert.equal(call.body.plan.configurations.length, 2);
    return reply(job('succeeded'), 202);
  });
  await migratePluginRelease({ source, confirm: confirmation }, {
    ...good.context, onPlan: ({ plan: shown }) => { shown.enabled = true; shown.configurations = []; },
  });
});

test('计划全部必填字段和每项快照均校验，拒绝伪造来源或发布身份', async () => {
  const cases = [
    null, [],
    ...Object.keys(plan()).map((key) => {
      const current = plan();
      delete current[key];
      return current;
    }),
    plan({ source: { ...source, source_url: 'https://other.test/release.json' } }),
    plan({ id: 'other' }), plan({ version: '2.0.0' }), plan({ revision: 'b'.repeat(64) }),
    plan({ plan_digest: 'opaque-token' }), plan({ enabled: null }),
    plan({ sources: [{ kind: 'component', id: 'old', revision, enabled: true, component_kind: null }] }),
    plan({ sources: [{ kind: 'component', id: 'old', revision: 'not-sha', enabled: true }] }),
    plan({ sources: [{ kind: 'release', id: 'old', revision, enabled: true }] }),
    plan({ sources: [{ kind: 'installation', id: 'old', revision }] }),
    plan({ configurations: [{ id: 'old', kind: 'server' }] }),
    plan({ configurations: [{ id: 'old', kind: 'tool', revision: null }] }),
    plan({ configurations: [{ id: 'old', kind: 'browser', revision: 42 }] }),
    plan({ configurations: [{ id: 'old', kind: 'browser', revision: 'bad\nrevision' }] }),
    plan({ issues: [{ code: 'bad\ncode', message: '问题', required: true }] }),
    plan({ issues: [{ code: 'bad', message: '问题' }] }),
  ];
  for (const current of cases) {
    const mock = fixture(() => reply(current));
    await assert.rejects(migratePluginRelease({ source, confirm: confirmation }, mock.context), /迁移计划/);
    assert.equal(mock.calls.length, 1);
  }
  const optionalKind = plan({ sources: [{ kind: 'component', id: 'old', revision, enabled: false }] });
  const mock = fixture(() => reply(optionalKind));
  assert.deepEqual((await migratePluginRelease({ source }, mock.context)).plan, optionalKind);
});

test('非法确认和更新参数在任何来源读取或网络请求前失败', async () => {
  const mock = fixture(() => assert.fail('不应调用网络'));
  for (const options of [
    { source: 'missing.zip', confirm: true },
    { source, confirm: 'yes' },
    { source, expectedRevision: revision },
    { source, updateId: 'demo' },
  ]) await assert.rejects(migratePluginRelease(options, mock.context), /confirm|旧修订/);
  assert.equal(mock.calls.length, 0);
});

test('ID与URL经原解析器转换，目录不携带宿主令牌且URL身份缺失不联网', async () => {
  const token = 'migration-session-test-token';
  const catalogSource = {
    ...source, source_url: `https://catalog.test/api/v1/resources/${revision}`,
  };
  const mock = fixture((call, init, url) => {
    if (url.hostname === 'catalog.test') {
      assert.equal(init.headers.authorization, undefined);
      assert.equal(init.credentials, 'omit');
      assert.equal(init.redirect, 'error');
      return new Response(JSON.stringify({
        total: 1, offset: 0, limit: 100,
        entries: [{
          id: 'demo', kind: 'plugin', version: '1.0.0', metadata_version: 1,
          resource_id: revision, details: { release_format_version: 2, host_api_version: 2 },
        }],
      }));
    }
    assert.equal(init.headers.authorization, `Bearer ${token}`);
    assert.deepEqual(call.body, { source: catalogSource });
    return reply(plan({ source: catalogSource }));
  }, { environment: { APK_API_TOKEN: token } });
  const result = await migratePluginRelease(
    parseOptions(['plugin', 'migrate', 'demo@latest', '--marketplace-url', 'https://catalog.test'], {}),
    mock.context,
  );
  assert.equal(result.plan.version, '1.0.0');
  assert.equal(mock.calls.length, 2);
  const direct = fixture((call) => {
    assert.deepEqual(call.body, { source });
    return reply(plan());
  });
  await migratePluginRelease({
    source: source.source_url, releaseId: 'demo', releaseVersion: '1.0.0', manifestSha256: revision,
  }, direct.context);
  await assert.rejects(migratePluginRelease({ source: source.source_url }, direct.context), /市场安装必须/);
  assert.equal(direct.calls.length, 1);
});

test('离线ZIP复用流式上传，预检与提交始终保留当次artifact身份', async () => {
  const root = process.env.DEVICEFORGE_MIGRATION_TEST_ROOT ?? tmpdir();
  assert.ok(root && isAbsolute(root), 'ZIP测试需要绝对临时根');
  await mkdir(root, { recursive: true });
  const directory = join(root, 'plugin-migration-unit');
  await mkdir(directory);
  const path = join(directory, '迁移发布.zip');
  const bytes = Buffer.alloc(256 * 1024, 42);
  await writeFile(path, bytes);
  let uploads = 0;
  let uploadUnknown = false;
  const offline = { kind: 'offline', artifact_id: 'original-artifact-id' };
  const stages = [];
  const mock = fixture(async (call, init) => {
    if (call.path.endsWith('/artifacts')) {
      uploads++;
      assert.equal(init.duplex, 'half');
      assert.equal(init.headers['content-length'], String(bytes.length));
      assert.equal(init.headers['content-type'], 'application/octet-stream');
      assert.equal(typeof call.body[Symbol.asyncIterator], 'function');
      let completed = 0, chunks = 0;
      for await (const chunk of call.body) {
        completed += chunk.length;
        chunks++;
      }
      assert.equal(completed, bytes.length);
      assert.ok(chunks > 1);
      if (uploadUnknown) throw new Error('模拟上传响应丢失');
      return reply({ id: offline.artifact_id }, 201);
    }
    if (call.path.endsWith('/migration-plan')) {
      assert.deepEqual(call.body, { source: offline });
      return reply(plan({ source: offline }));
    }
    assert.deepEqual(call.body.plan.source, offline);
    return reply(job('succeeded'), 202);
  });
  try {
    await migratePluginRelease({ source: path, confirm: confirmation }, {
      ...mock.context, onStage: (event) => stages.push(event),
    });
    assert.equal(uploads, 1);
    assert.equal(mock.calls.length, 3);
    assert.ok(stages.some((event) => event.phase === 'upload' && event.progress.completedBytes === bytes.length));
    uploadUnknown = true;
    await assert.rejects(migratePluginRelease({ source: path }, mock.context), /无法连接/);
    assert.equal(uploads, 2);
    assert.equal(mock.calls.length, 4);
  } finally {
    const parent = await realpath(root), actual = await realpath(directory), delta = relative(parent, actual);
    assert.ok(delta && !isAbsolute(delta) && delta !== '..' && !delta.startsWith(`..${sep}`));
    assert.equal(basename(actual), 'plugin-migration-unit');
    await rm(actual, { recursive: true, force: true });
  }
});

test('取消或期限到达只停止本地等待，不取消服务端也不重放提交', async () => {
  for (const mode of ['cancel', 'timeout']) {
    const controller = new AbortController();
    const saved = [];
    const mock = fixture((call) => {
      if (call.path.endsWith('/migration-plan')) return reply(plan());
      return reply(job(), call.path.endsWith('/migrate') ? 202 : 200);
    });
    await assert.rejects(migratePluginRelease({ source, confirm: confirmation }, {
      ...mock.context,
      signal: controller.signal,
      timeoutMs: mode === 'timeout' ? 60 : 1000,
      pollIntervalMs: mode === 'timeout' ? 20 : 1,
      onSubmitted: ({ data, logId: acceptedLog }) => saved.push([data.id, acceptedLog]),
      onProgress: () => { if (mode === 'cancel') controller.abort(); },
    }), /abort|timeout/i);
    assert.deepEqual(saved, [['migration-job', logId]]);
    assert.equal(mock.calls.filter((call) => call.path.endsWith('/migrate')).length, 1);
    assert.ok(mock.calls.every((call) => call.method !== 'DELETE' && !call.path.includes('cancel')));
    assert.equal(mock.calls.filter((call) => call.path.endsWith('/migration-plan')).length, 1);
  }
});

test('202与取消同时到达时仍先回报已受理任务身份', async () => {
  const controller = new AbortController();
  let accepted;
  const mock = fixture((call) => {
    if (call.path.endsWith('/migration-plan')) return reply(plan());
    controller.abort();
    return reply(job(), 202);
  });
  await assert.rejects(migratePluginRelease({ source, confirm: confirmation }, {
    ...mock.context, signal: controller.signal, onSubmitted: ({ data }) => { accepted = data.id; },
  }), /abort/i);
  assert.equal(accepted, 'migration-job');
  assert.equal(mock.calls.length, 2);
});

test('错误操作、换任务身份、失败和取消任务均不报告迁移完成', async () => {
  for (const wrong of [
    job('succeeded', { operation: 'installation.install' }),
    job('succeeded', { id: 'different-job' }),
    job('failed'), job('cancelled'), job('unknown'),
  ]) {
    const stages = [];
    const mock = fixture((call) => {
      if (call.path.endsWith('/migration-plan')) return reply(plan());
      if (call.path.endsWith('/migrate')) return reply(job(), 202);
      return reply(wrong);
    });
    await assert.rejects(migratePluginRelease({ source, confirm: confirmation }, {
      ...mock.context,
      onStage: (event) => stages.push(event),
      transport: async (url, init) => url.pathname.endsWith('/events')
        ? reply([]) : mock.context.transport(url, init),
    }), /身份、操作或状态|失败|取消/);
    assert.ok(!stages.some((event) => event.phase === 'complete'));
    assert.equal(mock.calls.filter((call) => call.path.endsWith('/migrate')).length, 1);
  }
});

test('预检与提交校验状态及日志ID，未知写请求不重试且错误载荷不泄漏', async () => {
  const token = 'private-migration-test-token';
  for (const phase of ['preflight', 'submit']) {
    for (const mode of ['status', 'log', 'network', 'http']) {
      const mock = fixture((call) => {
        const preflight = call.path.endsWith('/migration-plan');
        if (preflight && phase === 'submit') return reply(plan());
        if (mode === 'network') throw new Error(token);
        if (mode === 'log') return new Response(
          JSON.stringify({ log_id: 'mismatch', data: preflight ? plan() : job() }),
          { status: preflight ? 200 : 202, headers: { 'x-deviceforge-log-id': logId } },
        );
        if (mode === 'http') return new Response(
          JSON.stringify({ log_id: logId, error: { code: 'conflict', message: token } }),
          { status: 409, headers: { 'x-deviceforge-log-id': logId } },
        );
        return reply(preflight ? plan() : job(), preflight ? 202 : 200);
      }, { environment: { APK_API_TOKEN: token } });
      await assert.rejects(migratePluginRelease({ source, confirm: confirmation }, mock.context),
        (error) => {
          assert.ok(!error.message.includes(token));
          if (mode === 'http') assert.ok(error.message.includes(logId));
          return true;
        });
      assert.equal(mock.calls.length, phase === 'submit' ? 2 : 1);
    }
  }
});

test('预检后取消或展示回调失败不提交，事件观察失败继续读取原Job', async () => {
  for (const mode of ['cancel', 'callback']) {
    const controller = new AbortController();
    const mock = fixture(() => reply(plan()));
    await assert.rejects(migratePluginRelease({ source, confirm: confirmation }, {
      ...mock.context, signal: controller.signal,
      onPlan() {
        if (mode === 'cancel') controller.abort();
        else throw new Error('预检展示失败');
      },
    }), /abort|展示失败/i);
    assert.equal(mock.calls.length, 1);
  }
  const stages = [];
  const mock = fixture((call) => {
    if (call.path.endsWith('/migration-plan')) return reply(plan());
    if (call.path.endsWith('/migrate')) return reply(job(), 202);
    if (call.path.endsWith('/events')) throw new Error('观察失败');
    return reply(job('succeeded'));
  });
  const result = await migratePluginRelease({ source, confirm: confirmation }, {
    ...mock.context, onStage: (event) => stages.push(event),
  });
  assert.equal(result.job.status, 'succeeded');
  assert.ok(stages.some((event) => event.phase === 'observation-unavailable'));
  assert.equal(mock.calls.filter((call) => call.path.endsWith('/migrate')).length, 1);
});

test('真实CLI入口打印预检、受理和终态，变化拒绝且不输出任意源或问题文字', async () => {
  const previous = {
    argv: process.argv, fetch: globalThis.fetch, log: console.log, warn: console.warn,
    error: console.error, exitCode: process.exitCode, token: process.env.APK_API_TOKEN,
  };
  const cases = [
    { name: 'preview', confirmation: undefined, snapshot: plan() },
    { name: 'confirmed', confirmation, snapshot: plan() },
    { name: 'changed', confirmation, snapshot: plan({ plan_digest: 'd'.repeat(64) }) },
  ];
  try {
    delete process.env.APK_API_TOKEN;
    for (const current of cases) {
      const output = [], errors = [];
      const mock = fixture((call) => call.path.endsWith('/migration-plan')
        ? reply({ ...current.snapshot, issues: [{
          code: 'notice', required: false, message: '不可泄漏的任意远端文字',
        }] })
        : reply(job('succeeded'), 202));
      process.exitCode = undefined;
      process.argv = [process.execPath, 'deviceforge.mjs', 'plugin', 'migrate', source.source_url,
        '--api-url', 'http://127.0.0.1:7030', '--release-id', 'demo', '--release-version', '1.0.0',
        '--manifest-sha256', revision,
        ...(current.confirmation ? ['--confirm', current.confirmation] : []),
      ];
      globalThis.fetch = mock.context.transport;
      console.log = (value) => output.push(value);
      console.warn = () => {};
      console.error = (value) => errors.push(value);
      await import(new URL(`../bin/deviceforge.mjs?migration-unit=${current.name}`, import.meta.url));
      const shown = JSON.parse(output[0]);
      assert.equal(shown.log_id, logId);
      assert.equal(shown.plan.plan_digest, current.snapshot.plan_digest);
      assert.deepEqual(shown.plan.configurations, current.snapshot.configurations);
      assert.equal(shown.plan.source, undefined);
      assert.deepEqual(shown.plan.issues, [{ code: 'notice', required: false }]);
      assert.ok(!output.join('\n').includes('不可泄漏'));
      if (current.name === 'preview') {
        assert.match(output.at(-1), /仅完成迁移预检.*未提交/);
        assert.equal(mock.calls.length, 1);
      } else if (current.name === 'confirmed') {
        assert.match(output[1], /迁移任务已受理.*migration-job.*migration-unit-log/);
        assert.match(output.at(-1), /迁移任务.*已完成/);
        assert.equal(mock.calls.length, 2);
      } else {
        assert.equal(process.exitCode, 1);
        assert.match(errors[0], /计划已变化.*未提交/);
        assert.equal(mock.calls.length, 1);
      }
    }
  } finally {
    process.argv = previous.argv;
    globalThis.fetch = previous.fetch;
    console.log = previous.log;
    console.warn = previous.warn;
    console.error = previous.error;
    process.exitCode = previous.exitCode;
    if (previous.token === undefined) delete process.env.APK_API_TOKEN;
    else process.env.APK_API_TOKEN = previous.token;
  }
});

async function withOfflineConfirmationZip(run) {
  const root = process.env.DEVICEFORGE_MIGRATION_TEST_ROOT ?? tmpdir();
  await mkdir(root, { recursive: true });
  const directory = join(root, 'plugin-migration-offline-confirm-unit');
  await mkdir(directory);
  try {
    const path = join(directory, '两轮迁移.zip');
    const bytes = Buffer.from('两轮确认使用相同ZIP字节，真实归档校验由后端负责');
    await writeFile(path, bytes);
    await run(path, bytes);
  } finally {
    const parent = await realpath(root), actual = await realpath(directory), delta = relative(parent, actual);
    assert.ok(delta && !isAbsolute(delta) && delta !== '..' && !delta.startsWith(`..${sep}`));
    assert.equal(basename(actual), 'plugin-migration-offline-confirm-unit');
    await rm(actual, { recursive: true, force: true });
  }
}

function offlineConfirmationFixture(bytes, { changeSecondPlan, unknown } = {}) {
  const plans = [];
  let uploads = 0, submissions = 0;
  const mock = fixture(async (call) => {
    if (call.path.endsWith('/artifacts')) {
      uploads++;
      const chunks = [];
      for await (const chunk of call.body) chunks.push(chunk);
      assert.deepEqual(Buffer.concat(chunks), bytes);
      if (uploads === 2 && unknown === 'upload') throw new Error('第二轮上传已接收但响应丢失');
      return reply({ id: `offline-upload-${uploads}` }, 201);
    }
    if (call.path.endsWith('/migration-plan')) {
      assert.deepEqual(call.body, { source: { kind: 'offline', artifact_id: `offline-upload-${uploads}` } });
      const current = plan({ source: call.body.source });
      if (plans.length === 1) changeSecondPlan?.(current);
      const snapshot = structuredClone(current);
      snapshot.plan_digest = '';
      snapshot.source.artifact_id = '';
      snapshot.sources.sort((left, right) => left.id.localeCompare(right.id) ||
        Number(left.component_kind === 'browser') - Number(right.component_kind === 'browser'));
      snapshot.configurations.sort((left, right) => Number(left.kind === 'browser') -
        Number(right.kind === 'browser') || left.id.localeCompare(right.id));
      current.plan_digest = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
      plans.push(structuredClone(current));
      return reply(current);
    }
    assert.equal(call.path, '/api/v2/plugin-installations/migrate');
    submissions++;
    assert.equal(call.body.confirmed, true);
    assert.deepEqual(call.body.plan, plans.at(-1));
    assert.equal(call.body.plan.source.artifact_id, 'offline-upload-2');
    if (unknown === 'submit') throw new Error('第二轮迁移已接收但响应丢失');
    return reply(job('succeeded'), 202);
  });
  return { ...mock, plans, counts: () => ({ uploads, submissions }) };
}

test('离线两轮确认：同ZIP重上传取得不同artifact仍可确认，提交当前source与完整配置', async () => {
  await withOfflineConfirmationZip(async (path, bytes) => {
    const mock = offlineConfirmationFixture(bytes);
    const preview = await migratePluginRelease({ source: path }, mock.context);
    assert.deepEqual(mock.counts(), { uploads: 1, submissions: 0 });
    const completed = await migratePluginRelease({
      source: path, confirm: preview.plan.plan_digest,
    }, mock.context);
    assert.deepEqual(mock.counts(), { uploads: 2, submissions: 1 });
    assert.notDeepEqual(mock.plans[0].source, mock.plans[1].source);
    assert.equal(mock.plans[0].plan_digest, mock.plans[1].plan_digest);
    assert.deepEqual(completed.plan.configurations, preview.plan.configurations);
    assert.equal(completed.plan.source.artifact_id, 'offline-upload-2');
    assert.equal(completed.job.operation, 'installation.migrate');
    assert.deepEqual(mock.calls.map((call) => call.path.split('/').at(-1)), [
      'artifacts', 'migration-plan', 'artifacts', 'migration-plan', 'migrate',
    ]);
  });
});

test('离线两轮确认：排除artifact不排除配置CAS、清单修订、旧来源和启停变化', async () => {
  await withOfflineConfirmationZip(async (path, bytes) => {
    for (const changeSecondPlan of [
      (current) => { current.configurations[0].revision = 'configuration-created'; },
      (current) => { current.configurations[1].revision = null; },
      (current) => { current.revision = 'b'.repeat(64); },
      (current) => { current.sources[0].revision = 'd'.repeat(64); },
      (current) => { current.sources[0].enabled = true; current.enabled = true; },
    ]) {
      const mock = offlineConfirmationFixture(bytes, { changeSecondPlan });
      const preview = await migratePluginRelease({ source: path }, mock.context);
      await assert.rejects(migratePluginRelease({
        source: path, confirm: preview.plan.plan_digest,
      }, mock.context), /计划已变化.*未提交/);
      assert.deepEqual(mock.counts(), { uploads: 2, submissions: 0 });
      assert.notEqual(mock.plans[0].plan_digest, mock.plans[1].plan_digest);
    }
  });
});

test('离线两轮确认：摘要稳定也不能用第一轮artifact冒充当前预检source', async () => {
  await withOfflineConfirmationZip(async (path, bytes) => {
    const mock = offlineConfirmationFixture(bytes, {
      changeSecondPlan(current) { current.source = { kind: 'offline', artifact_id: 'offline-upload-1' }; },
    });
    const preview = await migratePluginRelease({ source: path }, mock.context);
    await assert.rejects(migratePluginRelease({
      source: path, confirm: preview.plan.plan_digest,
    }, mock.context), /迁移计划字段、来源/);
    assert.equal(mock.plans[0].plan_digest, mock.plans[1].plan_digest);
    assert.deepEqual(mock.counts(), { uploads: 2, submissions: 0 });
  });
});

test('离线两轮确认：第二轮上传或迁移提交未知均不自动重试', async () => {
  await withOfflineConfirmationZip(async (path, bytes) => {
    for (const unknown of ['upload', 'submit']) {
      const mock = offlineConfirmationFixture(bytes, { unknown });
      const preview = await migratePluginRelease({ source: path }, mock.context);
      await assert.rejects(migratePluginRelease({
        source: path, confirm: preview.plan.plan_digest,
      }, mock.context), /无法连接安装 API/);
      assert.deepEqual(mock.counts(), { uploads: 2, submissions: unknown === 'upload' ? 0 : 1 });
      assert.equal(mock.plans.length, unknown === 'upload' ? 1 : 2);
      assert.equal(mock.calls.length, unknown === 'upload' ? 3 : 5);
    }
  });
});
