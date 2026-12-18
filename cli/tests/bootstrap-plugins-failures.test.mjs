import test from 'node:test';
import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { bootstrapBundledPlugins } from '../src/bootstrap-plugins.mjs';

const installationsPath = '/api/v2/plugin-installations';
const artifactsPath = `${installationsPath}/artifacts`;
const logId = 'bootstrap-failures-unit-log';
const archiveBytes = Buffer.from('随附插件失败路径的离线上传夹具');
const response = (data, status = 200) =>
  new Response(JSON.stringify({ log_id: logId, data }), {
    status,
    headers: { 'content-type': 'application/json', 'x-deviceforge-log-id': logId },
  });
const job = (id, status) => ({ id, operation: 'installation.install', status });

async function fixture(context, ids = ['demo']) {
  const parent = await realpath(tmpdir());
  const root = await mkdtemp(join(parent, 'deviceforge-bootstrap-failures-'));
  context.after(async () => {
    const actual = await realpath(root);
    const difference = relative(parent, actual);
    assert.ok(
      difference &&
        !isAbsolute(difference) &&
        difference !== '..' &&
        !difference.startsWith(`..${sep}`) &&
        basename(actual).startsWith('deviceforge-bootstrap-failures-'),
    );
    await rm(actual, { recursive: true, force: true });
  });
  const userDirectory = join(root, '用户目录');
  await mkdir(userDirectory);
  const plugins = await Promise.all(
    ids.map(async (id) => {
      const archive = join(root, `${id}.zip`);
      await writeFile(archive, archiveBytes);
      return { id, version: '0.1.0', archive };
    }),
  );
  const statePath = join(userDirectory, 'bundled-plugins-state.json');
  const lockPath = join(userDirectory, 'bundled-plugins-state.lock');
  const calls = [];
  const statuses = [];
  const installed = new Map();
  const respond = (request) => {
    if (/^\/api\/v2\/jobs\/[A-Za-z0-9-]+\/events$/.test(request.path) && request.method === 'GET')
      return response([]);
    if (request.path === installationsPath && request.method === 'GET')
      return response([...installed.values()]);
    if (request.path === artifactsPath && request.method === 'POST') {
      const id = request.filename.replace(/\.zip$/, '');
      assert.ok(ids.includes(id));
      return response({ id: `artifact-${id}` }, 201);
    }
    if (request.path === installationsPath && request.method === 'POST') {
      const id = request.body.source.artifact_id.replace(/^artifact-/, '');
      assert.ok(ids.includes(id));
      assert.deepEqual(request.body, {
        source: { kind: 'offline', artifact_id: `artifact-${id}` },
        expected_revision: null,
      });
      installed.set(id, { id, version: '0.1.0', enabled: true });
      return response(job(`job-${id}`, 'succeeded'), 202);
    }
    assert.fail(`未声明的模拟请求：${request.method} ${request.path}`);
  };
  const run = (handler = respond, overrides = {}) =>
    bootstrapBundledPlugins(
      { plugins, userDirectory, apiUrl: 'http://bootstrap-failures.invalid:45999' },
      {
        environment: {},
        onStatus: (message) => statuses.push(message),
        timeoutMs: 10000,
        pluginTimeoutMs: 5000,
        pollIntervalMs: 1,
        ...overrides,
        transport: async (url, init) => {
          const request = {
            path: url.pathname,
            method: init.method ?? 'GET',
            filename: url.searchParams.get('filename'),
          };
          calls.push(request);
          if (init.body !== undefined) {
            if (typeof init.body === 'string') request.body = JSON.parse(init.body);
            else {
              const chunks = [];
              for await (const chunk of init.body) chunks.push(chunk);
              assert.deepEqual(Buffer.concat(chunks), archiveBytes);
            }
          }
          return handler(request, init);
        },
      },
    );
  const readState = async () => {
    try {
      return JSON.parse(await readFile(statePath, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  };
  const readStates = async () => {
    const value = await readState();
    return value === null
      ? null
      : {
          format_version: value.format_version,
          plugins: value.plugins.map((record) => ({
            id: record.id,
            state: record.state,
            ...(Object.hasOwn(record, 'job_id') ? { job_id: record.job_id } : {}),
          })),
        };
  };
  const seed = async (records) => {
    const bytes = Buffer.from(
      JSON.stringify({ format_version: 1, plugins: records }, null, 2) + '\n',
    );
    await writeFile(statePath, bytes);
    return bytes;
  };
  const trace = () => calls.map((request) => `${request.method} ${request.path}`);
  const assertUnlocked = () => assert.rejects(lstat(lockPath), { code: 'ENOENT' });
  return {
    run,
    respond,
    seed,
    readState,
    readStates,
    trace,
    assertUnlocked,
    calls,
    statuses,
    installed,
    statePath,
    lockPath,
  };
}

test('首项安装任务失败后保留原任务并继续安装后续项', async (context) => {
  const data = await fixture(context, ['first', 'second']);
  await data.run((request) => {
    if (
      request.path === installationsPath &&
      request.method === 'POST' &&
      request.body.source.artifact_id === 'artifact-first'
    )
      return response(job('job-first', 'failed'), 202);
    return data.respond(request);
  });
  assert.deepEqual((await data.readStates()).plugins, [
    { id: 'first', state: 'retry', job_id: 'job-first' },
    { id: 'second', state: 'installed' },
  ]);
  assert.deepEqual(
    data.calls
      .filter((request) => request.path === artifactsPath)
      .map((request) => request.filename),
    ['first.zip', 'second.zip'],
  );
  assert.equal(data.calls.filter((request) => request.method === 'POST').length, 4);
  assert.ok(
    data.statuses.some((message) => message.includes('job-first') && message.includes('失败')),
  );
  assert.ok(data.statuses.some((message) => message.includes('second 已安装')));
  await data.assertUnlocked();
});

test('上传响应丢失但尚未提交安装时下次可重新上传，安装仅提交一次', async (context) => {
  const data = await fixture(context);
  await data.run((request) => {
    if (request.path === artifactsPath) throw new Error('模拟上传响应丢失，未提交安装');
    return data.respond(request);
  });
  assert.equal(
    data.calls.filter((request) => request.path === installationsPath && request.method === 'POST')
      .length,
    0,
  );
  assert.equal(await data.readState(), null);
  await data.run();
  assert.equal(data.calls.filter((request) => request.path === artifactsPath).length, 2);
  assert.equal(
    data.calls.filter((request) => request.path === installationsPath && request.method === 'POST')
      .length,
    1,
  );
  assert.deepEqual((await data.readStates()).plugins, [{ id: 'demo', state: 'installed' }]);
  await data.assertUnlocked();
});

test('安装提交结果未知时保存pending且重启不再次POST', async (context) => {
  const data = await fixture(context);
  const handler = (request) => {
    if (request.method === 'POST' && request.path === installationsPath)
      throw new Error('模拟服务接收安装请求后连接中断');
    return data.respond(request);
  };
  await data.run(handler);
  const afterUnknown = await data.readStates();
  const writes = data.trace().filter((entry) => entry.startsWith('POST '));
  data.calls.length = 0;
  await data.run(handler);
  assert.deepEqual(
    { afterUnknown, writes, restart: data.trace() },
    {
      afterUnknown: { format_version: 1, plugins: [{ id: 'demo', state: 'pending' }] },
      writes: [`POST ${artifactsPath}`, `POST ${installationsPath}`],
      restart: [`GET ${installationsPath}`],
    },
  );
  assert.deepEqual(await data.readStates(), afterUnknown);
  assert.ok(
    data.statuses.some((message) => message.includes('结果未知') && message.includes('未重复提交')),
  );
  await data.assertUnlocked();
});

test('HTTP安装任务成功但列表缺少目标ID时保留pending而不误记installed', async (context) => {
  const data = await fixture(context);
  data.installed.set('another-plugin', { id: 'another-plugin' });
  await data.run((request) => {
    if (request.path === installationsPath && request.method === 'POST')
      return response(job('job-unconfirmed', 'succeeded'), 202);
    return data.respond(request);
  });
  assert.deepEqual((await data.readStates()).plugins, [
    { id: 'demo', state: 'pending', job_id: 'job-unconfirmed' },
  ]);
  assert.deepEqual(data.trace(), [
    `GET ${installationsPath}`,
    `POST ${artifactsPath}`,
    `POST ${installationsPath}`,
    `GET ${installationsPath}`,
    `GET ${installationsPath}`,
  ]);
  assert.ok(data.statuses.some((message) => message.includes('未查到对应插件')));
  assert.ok(data.statuses.every((message) => !message.includes('demo 已安装')));
  await data.assertUnlocked();
});

test('用户目录已有锁时零网络请求且不删除他人锁或改写用户状态', async (context) => {
  const data = await fixture(context);
  const original = await data.seed([{ id: 'user-plugin', state: 'pending', job_id: 'user-job' }]);
  await mkdir(data.lockPath);
  const markerPath = join(data.lockPath, 'owner.txt');
  const marker = Buffer.from('另一启动者持有的锁');
  await writeFile(markerPath, marker);
  await assert.rejects(data.run(), /随附插件初始化正在执行/);
  assert.deepEqual(data.calls, []);
  assert.ok((await lstat(data.lockPath)).isDirectory());
  assert.deepEqual(await readFile(markerPath), marker);
  assert.deepEqual(await readFile(data.statePath), original);
});

test('损坏状态原字节保留且不请求网络并回收本次锁', async (context) => {
  for (const [label, bytes] of [
    ['无效JSON与原始非UTF8字节', Buffer.from([0xff, 0xfe, 0x7b, 0x22, 0x70])],
    [
      '同一插件记录重复',
      Buffer.from(
        JSON.stringify({
          format_version: 1,
          plugins: [
            { id: 'demo', state: 'installed' },
            { id: 'demo', state: 'pending', job_id: 'original-job' },
          ],
        }),
      ),
    ],
  ]) {
    await context.test(label, async (subcontext) => {
      const data = await fixture(subcontext);
      await writeFile(data.statePath, bytes);
      await assert.rejects(data.run(), /随附插件安装记录/);
      assert.deepEqual(data.calls, []);
      assert.deepEqual(await readFile(data.statePath), bytes);
      await data.assertUnlocked();
    });
  }
});

test('取消及两级超时均保留原Job身份并回收锁', async (context) => {
  for (const mode of ['主动取消', '整体超时', '单插件超时']) {
    await context.test(mode, { timeout: 8000 }, async (subcontext) => {
      const data = await fixture(subcontext);
      const controller = new AbortController();
      const cancellation = new Error('单元测试主动取消初始化');
      let polls = 0;
      const handler = async (request, init) => {
        if (request.path === installationsPath && request.method === 'POST')
          return response(job('original-job', 'queued'), 202);
        if (request.path === '/api/v2/jobs/original-job') {
          polls += 1;
          if (mode === '主动取消') controller.abort(cancellation);
          await delay(6000, undefined, { signal: init.signal });
          assert.fail('取消或超时后不应继续等待原任务');
        }
        return data.respond(request);
      };
      const running = data.run(handler, {
        signal: controller.signal,
        timeoutMs: mode === '整体超时' ? 1000 : 7000,
        pluginTimeoutMs: mode === '单插件超时' ? 1000 : 5000,
      });
      if (mode === '主动取消') await assert.rejects(running, (error) => error === cancellation);
      else if (mode === '整体超时') await assert.rejects(running, { name: 'TimeoutError' });
      else {
        await running;
        assert.ok(data.statuses.some((message) => message.includes('初始化未完成')));
      }
      assert.equal(polls, 1);
      assert.deepEqual((await data.readStates()).plugins, [
        { id: 'demo', state: 'pending', job_id: 'original-job' },
      ]);
      assert.deepEqual(data.trace(), [
        `GET ${installationsPath}`,
        `POST ${artifactsPath}`,
        `POST ${installationsPath}`,
        'GET /api/v2/jobs/original-job/events',
        'GET /api/v2/jobs/original-job',
        ...(mode === '单插件超时' ? [`GET ${installationsPath}`] : []),
      ]);
      await data.assertUnlocked();
      data.calls.length = 0;
      await data.run((request) => {
        if (request.path === '/api/v2/jobs/original-job')
          return response(job('original-job', 'failed'));
        return data.respond(request);
      });
      assert.deepEqual(data.trace(), [
        `GET ${installationsPath}`,
        'GET /api/v2/jobs/original-job',
        `GET ${installationsPath}`,
      ]);
      assert.deepEqual((await data.readStates()).plugins, [
        { id: 'demo', state: 'retry', job_id: 'original-job' },
      ]);
      await data.assertUnlocked();
    });
  }
});

test('上轮pending原Job回读为failed时保留终态，多次重启仍不重提安装', async (context) => {
  const data = await fixture(context);
  const userRecord = { id: 'user-plugin', state: 'installed' };
  await data.seed([userRecord, { id: 'demo', state: 'pending', job_id: 'previous-job' }]);
  await data.run((request) => {
    if (request.path === '/api/v2/jobs/previous-job')
      return response(job('previous-job', 'failed'));
    return data.respond(request);
  });
  assert.deepEqual(data.trace(), [
    `GET ${installationsPath}`,
    'GET /api/v2/jobs/previous-job',
    `GET ${installationsPath}`,
  ]);
  assert.deepEqual((await data.readState()).plugins, [
    userRecord,
    { id: 'demo', state: 'retry', job_id: 'previous-job' },
  ]);
  await data.assertUnlocked();
  data.calls.length = 0;
  await data.run();
  await data.run();
  assert.deepEqual(data.trace(), [`GET ${installationsPath}`, `GET ${installationsPath}`]);
  assert.deepEqual((await data.readState()).plugins, [
    userRecord,
    { id: 'demo', state: 'retry', job_id: 'previous-job' },
  ]);
  assert.ok(
    data.statuses.some((message) => message.includes('显式重试') && message.includes('未重复提交')),
  );
  await data.assertUnlocked();
});

test('用户取消的安装不会因普通重启而重新上传和提交', async (context) => {
  const data = await fixture(context);
  await data.run((request) => {
    if (request.path === installationsPath && request.method === 'POST')
      return response(job('cancelled-by-user', 'cancelled'), 202);
    return data.respond(request);
  });
  data.calls.length = 0;
  await data.run();
  assert.deepEqual(data.trace(), [`GET ${installationsPath}`]);
  assert.deepEqual((await data.readStates()).plugins, [
    { id: 'demo', state: 'retry', job_id: 'cancelled-by-user' },
  ]);
  await data.assertUnlocked();
});

test('并发bootstrap只有一个写入者且保留用户已有状态', { timeout: 8000 }, async (context) => {
  const data = await fixture(context);
  const userRecord = { id: 'user-plugin', state: 'pending', job_id: 'user-original-job' };
  const original = await data.seed([userRecord]);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const writer = data.run(async (request) => {
    if (request.path === artifactsPath) {
      entered.resolve();
      await release.promise;
    }
    return data.respond(request);
  });
  try {
    await Promise.race([
      entered.promise,
      writer.then(() => assert.fail('首个启动者应在上传阶段持锁等待')),
    ]);
    const callsBefore = data.trace();
    await assert.rejects(data.run(), /随附插件初始化正在执行/);
    assert.deepEqual(data.trace(), callsBefore);
    assert.deepEqual(await readFile(data.statePath), original);
    assert.ok((await lstat(data.lockPath)).isDirectory());
  } finally {
    release.resolve();
    await writer;
  }
  assert.deepEqual((await data.readState()).plugins, [
    userRecord,
    { id: 'demo', state: 'installed' },
  ]);
  assert.deepEqual(data.trace(), [
    `GET ${installationsPath}`,
    `POST ${artifactsPath}`,
    `POST ${installationsPath}`,
    `GET ${installationsPath}`,
  ]);
  await data.assertUnlocked();
});
