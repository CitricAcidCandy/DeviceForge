import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, isAbsolute, sep } from 'node:path';
import { installPluginRelease, waitInstallationJob } from '../src/plugin-installations.mjs';

const logId = 'installation-progress-unit';
const source = {
  kind: 'market',
  source_url: 'https://market.example.invalid/release.json',
  release_id: 'demo',
  version: '0.1.0',
  manifest_sha256: 'a'.repeat(64),
};

test('安装提交前等待记录落盘，任务进度也等待异步持久化', async () => {
  const order = [];
  const result = await installPluginRelease(
    { source },
    {
      environment: {},
      async onBeforeSubmit() {
        await Promise.resolve();
        order.push('已记录提交意图');
      },
      async onProgress({ jobId }) {
        await Promise.resolve();
        order.push(`已记录任务:${jobId}`);
      },
      transport: async () => {
        assert.deepEqual(order, ['已记录提交意图']);
        order.push('已提交');
        return new Response(
          JSON.stringify({
            log_id: logId,
            data: {
              id: 'progress-job',
              operation: 'installation.install',
              status: 'succeeded',
            },
          }),
          { status: 202, headers: { 'x-deviceforge-log-id': logId } },
        );
      },
    },
  );
  assert.equal(result.job.id, 'progress-job');
  assert.deepEqual(order, ['已记录提交意图', '已提交', '已记录任务:progress-job']);
});

test('提交意图持久化失败时不发出业务安装请求', async () => {
  let requests = 0;
  await assert.rejects(
    installPluginRelease(
      { source },
      {
        environment: {},
        onBeforeSubmit: async () => {
          throw new Error('模拟记录写入失败');
        },
        transport: async () => {
          requests += 1;
        },
      },
    ),
    /模拟记录写入失败/,
  );
  assert.equal(requests, 0);
});

test('原任务回读仍校验操作身份，不把其他任务当成插件安装', async () => {
  await assert.rejects(
    waitInstallationJob(
      {
        data: {
          id: 'wrong-job',
          operation: 'installation.cleanup',
          status: 'succeeded',
        },
        logId,
      },
      () => {},
      { expectedOperation: 'installation.install' },
    ),
    /身份、操作或状态无效/,
  );
});

test('收到202同时取消时仍先持久化原任务身份', async () => {
  const controller = new AbortController();
  let saved;
  await assert.rejects(
    installPluginRelease(
      { source },
      {
        environment: {},
        signal: controller.signal,
        onSubmitted: async ({ data }) => {
          await Promise.resolve();
          saved = data.id;
        },
        transport: async () => {
          controller.abort();
          return new Response(
            JSON.stringify({
              log_id: logId,
              data: {
                id: 'accepted-before-abort',
                operation: 'installation.install',
                status: 'queued',
              },
            }),
            { status: 202, headers: { 'x-deviceforge-log-id': logId } },
          );
        },
      },
    ),
    { name: 'AbortError' },
  );
  assert.equal(saved, 'accepted-before-abort');
});

const job = (status = 'queued') => ({
  id: 'progress-job',
  operation: 'installation.install',
  status,
});
const reply = (data, status = 200) =>
  new Response(JSON.stringify({ log_id: logId, data }), {
    status,
    headers: { 'x-deviceforge-log-id': logId },
  });
const event = (
  sequence = 1,
  progress = {
    stage: 'downloading',
    resource_id: 'codex-cli',
    completed_bytes: 50,
    total_bytes: 100,
  },
) => ({ sequence, job_id: 'progress-job', timestamp: sequence, status: 'running', progress });

test('结构化事件独立于可靠任务记录，先落盘再按游标读取公开事件', async () => {
  const calls = [],
    saved = [],
    stages = [];
  let polls = 0;
  const result = await installPluginRelease(
    { source },
    {
      environment: {},
      pollIntervalMs: 1,
      async onBeforeSubmit() {
        await Promise.resolve();
        saved.push('intent');
      },
      async onSubmitted({ data }) {
        await Promise.resolve();
        saved.push(data.id);
      },
      async onProgress(value) {
        await Promise.resolve();
        assert.equal(value.jobId, 'progress-job');
        assert.equal(value.logId, logId);
        assert.equal(value.phase, undefined);
        saved.push(value.status);
      },
      onStage(value) {
        stages.push(value);
      },
      async transport(url, init) {
        calls.push(`${init.method ?? 'GET'} ${url.pathname}${url.search}`);
        if (init.method === 'POST') {
          assert.deepEqual(saved, ['intent']);
          return reply(job(), 202);
        }
        if (url.pathname.endsWith('/events')) {
          assert.equal(saved.at(-1), polls === 0 ? 'queued' : 'running');
          assert.equal(url.searchParams.get('after'), polls === 0 ? '0' : '2');
          return reply(
            polls === 0
              ? [event(1), event(2)]
              : [
                  event(3, {
                    stage: 'verifying',
                    resource_id: 'codex-cli',
                    completed_bytes: 100,
                    total_bytes: 100,
                  }),
                ],
          );
        }
        polls += 1;
        return reply(job(polls === 1 ? 'running' : 'succeeded'));
      },
    },
  );
  assert.equal(result.job.status, 'succeeded');
  assert.deepEqual(saved, ['intent', 'progress-job', 'queued', 'running', 'succeeded']);
  assert.equal(calls.filter((value) => value.startsWith('POST')).length, 1);
  assert.equal(calls.filter((value) => value.includes('/events')).length, 2);
  assert.deepEqual(
    stages.filter((value) => value.sequence).map((value) => value.sequence),
    [1, 2, 3],
  );
  assert.deepEqual(
    stages.find((value) => value.sequence === 1),
    {
      phase: 'job',
      jobId: 'progress-job',
      sequence: 1,
      status: 'running',
      stage: 'downloading',
      resource: 'codex-cli',
      progress: { completedBytes: 50, totalBytes: 100 },
    },
  );
  assert.equal(stages.at(-1).phase, 'complete');
});

test('无阶段观察者与所有已知终态均不增加事件请求', async () => {
  for (const status of ['queued', 'succeeded', 'failed', 'cancelled']) {
    for (const observed of [false, true]) {
      if (status === 'queued' && observed) continue;
      const calls = [],
        stages = [];
      const pending = installPluginRelease(
        { source },
        {
          environment: {},
          pollIntervalMs: 1,
          ...(observed
            ? {
                onStage(value) {
                  stages.push(value);
                },
              }
            : {}),
          transport: async (url, init) => {
            calls.push(url.pathname);
            return reply(
              job(init.method === 'POST' ? status : 'succeeded'),
              init.method === 'POST' ? 202 : 200,
            );
          },
        },
      );
      if (['failed', 'cancelled'].includes(status)) await assert.rejects(pending, /失败|取消/);
      else await pending;
      assert.ok(calls.every((path) => !path.endsWith('/events')));
      assert.equal(calls.length, status === 'queued' ? 2 : 1);
      if (observed && ['failed', 'cancelled'].includes(status))
        assert.deepEqual(
          stages
            .filter((value) => ['failed', 'cancelled'].includes(value.phase))
            .map((value) => value.phase),
          [status],
        );
    }
  }
});

test('提交回执或原任务进度持久化失败时不轮询、不重放', async () => {
  for (const callback of ['onSubmitted', 'onProgress']) {
    const calls = [];
    await assert.rejects(
      installPluginRelease(
        { source },
        {
          environment: {},
          onStage() {},
          [callback]: async () => {
            throw new Error('受控持久化失败');
          },
          transport: async (url, init) => {
            calls.push(init.method);
            return reply(job(), 202);
          },
        },
      ),
      /受控持久化失败/,
    );
    assert.deepEqual(calls, ['POST']);
  }
});

test('同步和异步阶段观察异常不改变原安装终态', async () => {
  for (const onStage of [
    () => {
      throw new Error('观察异常');
    },
    async () => {
      throw new Error('异步观察异常');
    },
  ]) {
    const result = await installPluginRelease(
      { source },
      {
        environment: {},
        pollIntervalMs: 1,
        onStage,
        transport: async (url, init) =>
          init.method === 'POST'
            ? reply(job(), 202)
            : reply(url.pathname.endsWith('/events') ? [event()] : job('succeeded')),
      },
    );
    assert.equal(result.job.status, 'succeeded');
  }
});

test('旧宿主404只降级一次，仍由原Job确认configuration_required安装结果', async () => {
  const calls = [],
    stages = [];
  let polls = 0;
  const result = await installPluginRelease(
    { source },
    {
      environment: {},
      pollIntervalMs: 1,
      onStage: (value) => stages.push(value),
      transport: async (url, init) => {
        calls.push(init.method ?? 'GET');
        if (init.method === 'POST') return reply(job(), 202);
        if (url.pathname.endsWith('/events'))
          return new Response('旧服务无事件入口', { status: 404 });
        polls += 1;
        return reply({
          ...job(polls === 1 ? 'running' : 'succeeded'),
          result: { status: 'configuration_required' },
        });
      },
    },
  );
  assert.equal(result.job.result.status, 'configuration_required');
  assert.deepEqual(
    stages.filter((value) => value.phase === 'observation-unavailable'),
    [{ phase: 'observation-unavailable', reason: 'unsupported' }],
  );
  assert.deepEqual(calls, ['POST', 'GET', 'GET', 'GET']);
});

test('事件数组、归属、顺序、阶段、资源与字节异常只关闭观察', async () => {
  const invalid = [
    {},
    Array.from({ length: 201 }, (_, index) => event(index + 1)),
    [{ ...event(), job_id: 'another-job' }],
    [event(0)],
    [event(), event()],
    [{ ...event(), timestamp: -1 }],
    [{ ...event(), status: 'unknown' }],
    [event(1, { stage: 'unknown', resource_id: null, completed_bytes: 0, total_bytes: null })],
    ...['G:/private/file', 'https://private.invalid', 'x'.repeat(201), '\n伪造日志'].map(
      (resource_id) => [
        event(1, { stage: 'downloading', resource_id, completed_bytes: 0, total_bytes: null }),
      ],
    ),
    ...[-1, 0.5, Number.MAX_SAFE_INTEGER + 1].map((completed_bytes) => [
      event(1, { stage: 'downloading', resource_id: null, completed_bytes, total_bytes: null }),
    ]),
    [event(1, { stage: 'downloading', resource_id: null, completed_bytes: 2, total_bytes: 1 })],
    [event(1, { stage: 'downloading', resource_id: null, completed_bytes: 0 })],
  ];
  for (const data of invalid) {
    const stages = [],
      calls = [];
    const result = await installPluginRelease(
      { source },
      {
        environment: {},
        pollIntervalMs: 1,
        onStage: (value) => stages.push(value),
        transport: async (url, init) => {
          calls.push(init.method ?? 'GET');
          if (init.method === 'POST') return reply(job(), 202);
          return reply(url.pathname.endsWith('/events') ? data : job('succeeded'));
        },
      },
    );
    assert.equal(result.job.status, 'succeeded');
    assert.equal(stages.filter((value) => value.sequence !== undefined).length, 0);
    assert.equal(stages.filter((value) => value.phase === 'observation-unavailable').length, 1);
    assert.deepEqual(calls, ['POST', 'GET', 'GET']);
  }
});

test('事件响应超过1MiB即取消正文并降级，原安装仍成功', async () => {
  const stages = [];
  let cancelled = false;
  const result = await installPluginRelease(
    { source },
    {
      environment: {},
      pollIntervalMs: 1,
      onStage: (value) => stages.push(value),
      transport: async (url, init) => {
        if (init.method === 'POST') return reply(job(), 202);
        if (!url.pathname.endsWith('/events')) return reply(job('succeeded'));
        return new Response(
          new ReadableStream({
            pull(controller) {
              controller.enqueue(new Uint8Array(1024 * 1024 + 1));
            },
            cancel() {
              cancelled = true;
            },
          }),
          { headers: { 'x-deviceforge-log-id': logId } },
        );
      },
    },
  );
  assert.equal(result.job.status, 'succeeded');
  assert.equal(cancelled, true);
  assert.ok(stages.some((value) => value.phase === 'observation-unavailable'));
});

test('事件日志ID不一致时不采用事件，仍回读原任务', async () => {
  const stages = [];
  const result = await installPluginRelease(
    { source },
    {
      environment: {},
      pollIntervalMs: 1,
      onStage: (value) => stages.push(value),
      transport: async (url, init) => {
        if (init.method === 'POST') return reply(job(), 202);
        if (!url.pathname.endsWith('/events')) return reply(job('succeeded'));
        return new Response(JSON.stringify({ log_id: 'wrong', data: [event()] }), {
          headers: { 'x-deviceforge-log-id': logId },
        });
      },
    },
  );
  assert.equal(result.job.status, 'succeeded');
  assert.ok(!stages.some((value) => value.sequence !== undefined));
});

test('取消卡住的事件读取不会被观察降级吞掉，也不会重发安装', async () => {
  const controller = new AbortController(),
    calls = [],
    stages = [];
  let saved;
  await assert.rejects(
    installPluginRelease(
      { source },
      {
        environment: {},
        signal: controller.signal,
        onSubmitted: async ({ data }) => {
          saved = data.id;
        },
        onStage: (value) => stages.push(value),
        transport: async (url, init) => {
          calls.push(init.method ?? 'GET');
          if (init.method === 'POST') return reply(job(), 202);
          controller.abort();
          return new Promise(() => {});
        },
      },
    ),
    { name: 'AbortError' },
  );
  assert.equal(saved, 'progress-job');
  assert.deepEqual(calls, ['POST', 'GET']);
  assert.ok(!stages.some((value) => value.phase === 'observation-unavailable'));
  assert.equal(stages.at(-1).phase, 'cancelled');
});

test('无响应事件有独立观察期限，原任务轮询另有总期限', async () => {
  const stages = [],
    calls = [];
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    const result = await waitInstallationJob(
      { data: job(), logId },
      async (path) => {
        calls.push(path);
        if (path.includes('/events')) return new Promise(() => {});
        return { data: job('succeeded') };
      },
      { onStage: (value) => stages.push(value), eventTimeoutMs: 5, pollIntervalMs: 1 },
    );
    assert.equal(result.job.status, 'succeeded');
    assert.equal(calls.length, 2);
    assert.ok(stages.some((value) => value.phase === 'observation-unavailable'));
    await assert.rejects(
      waitInstallationJob({ data: job(), logId }, async () => new Promise(() => {}), {
        timeoutMs: 10,
        pollIntervalMs: 1,
      }),
      { name: 'TimeoutError' },
    );
  } finally {
    clearTimeout(keepAlive);
  }
});

test('离线文件流逐块报告上传字节，阶段事件不暴露本地路径', async () => {
  const root = await mkdtemp(join(tmpdir(), 'deviceforge-progress-unit-'));
  try {
    const path = join(root, '本地秘密.zip'),
      bytes = Buffer.alloc(192 * 1024, 7),
      stages = [];
    await writeFile(path, bytes);
    const result = await installPluginRelease(
      { source: path },
      {
        environment: {},
        onStage: (value) => stages.push(value),
        transport: async (url, init) => {
          if (url.pathname.endsWith('/artifacts')) {
            assert.equal(init.headers['content-length'], String(bytes.length));
            const chunks = [];
            for await (const chunk of init.body) chunks.push(chunk);
            assert.deepEqual(Buffer.concat(chunks), bytes);
            return reply({ id: 'uploaded-artifact' }, 201);
          }
          assert.equal(JSON.parse(init.body).source.artifact_id, 'uploaded-artifact');
          return reply(job('succeeded'), 202);
        },
      },
    );
    assert.equal(result.job.status, 'succeeded');
    const uploads = stages.filter((value) => value.phase === 'upload');
    assert.ok(uploads.length >= 3);
    assert.equal(uploads[0].progress.completedBytes, 0);
    assert.equal(uploads.at(-1).progress.completedBytes, bytes.length);
    assert.ok(uploads.every((value) => value.progress.totalBytes === bytes.length));
    assert.ok(!JSON.stringify(stages).includes(path));
    assert.deepEqual(
      stages.filter((value) => value.phase !== 'upload').map((value) => value.phase),
      ['prepare', 'submit', 'complete'],
    );
  } finally {
    const actual = await realpath(root),
      parent = await realpath(tmpdir()),
      delta = relative(parent, actual);
    assert.ok(delta && !isAbsolute(delta) && delta !== '..' && !delta.startsWith('..' + sep));
    await rm(actual, { recursive: true, force: true });
  }
});

test('事件网络故障和后续旧游标不会触发重新提交或污染终态', async () => {
  for (const failure of ['network', 'cursor']) {
    const stages = [],
      calls = [];
    let polls = 0;
    const result = await installPluginRelease(
      { source },
      {
        environment: {},
        pollIntervalMs: 1,
        onStage: (value) => stages.push(value),
        transport: async (url, init) => {
          calls.push(init.method ?? 'GET');
          if (init.method === 'POST') return reply(job(), 202);
          if (url.pathname.endsWith('/events')) {
            if (failure === 'network') throw new Error('任意网络详情');
            return reply([event(1)]);
          }
          polls += 1;
          return reply(job(polls === 1 ? 'running' : 'succeeded'));
        },
      },
    );
    assert.equal(result.job.status, 'succeeded');
    assert.equal(calls.filter((value) => value === 'POST').length, 1);
    assert.equal(
      stages.filter((value) => value.sequence === 1).length,
      failure === 'cursor' ? 1 : 0,
    );
    assert.equal(stages.filter((value) => value.phase === 'observation-unavailable').length, 1);
  }
});

test('事件取消和持续running事件均受原安装总期限约束', async () => {
  const calls = [],
    stages = [];
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    await assert.rejects(
      installPluginRelease(
        { source },
        {
          environment: {},
          timeoutMs: 20,
          pollIntervalMs: 1,
          onStage: (value) => stages.push(value),
          transport: async (url, init) => {
            calls.push(init.method ?? 'GET');
            if (init.method === 'POST') return reply(job(), 202);
            if (url.pathname.endsWith('/events')) return new Promise(() => {});
            throw new Error('不应继续轮询');
          },
        },
      ),
      { name: 'TimeoutError' },
    );
    assert.deepEqual(calls, ['POST', 'GET']);
    assert.ok(!stages.some((value) => value.phase === 'observation-unavailable'));
    assert.equal(stages.at(-1).phase, 'failed');
    let sequence = 0;
    await assert.rejects(
      waitInstallationJob(
        { data: job(), logId },
        async (path) => ({
          data: path.includes('/events') ? [event(++sequence)] : job('running'),
        }),
        { timeoutMs: 15, pollIntervalMs: 1, onStage() {} },
      ),
      { name: 'TimeoutError' },
    );
  } finally {
    clearTimeout(keepAlive);
  }
});

test('已持久化queued任务时同步取消不会发出事件或任务回读', async () => {
  const controller = new AbortController(),
    calls = [];
  await assert.rejects(
    installPluginRelease(
      { source },
      {
        environment: {},
        signal: controller.signal,
        onStage() {},
        async onProgress({ jobId }) {
          await Promise.resolve();
          assert.equal(jobId, 'progress-job');
          controller.abort();
        },
        transport: async (url, init) => {
          calls.push(init.method ?? 'GET');
          return reply(job(), 202);
        },
      },
    ),
    { name: 'AbortError' },
  );
  assert.deepEqual(calls, ['POST']);
});

test('流式上传中途取消时关闭源流，不提交业务安装且报告取消', async () => {
  const root = await mkdtemp(join(tmpdir(), 'deviceforge-progress-abort-unit-'));
  try {
    const path = join(root, 'upload.zip'),
      controller = new AbortController(),
      calls = [],
      stages = [];
    await writeFile(path, Buffer.alloc(192 * 1024, 7));
    await assert.rejects(
      installPluginRelease(
        { source: path },
        {
          environment: {},
          signal: controller.signal,
          onStage: (value) => stages.push(value),
          transport: async (url, init) => {
            calls.push(url.pathname);
            for await (const chunk of init.body) {
              assert.ok(chunk.length > 0);
              controller.abort();
            }
            return reply({ id: 'cancelled-upload' }, 201);
          },
        },
      ),
      { name: 'AbortError' },
    );
    assert.deepEqual(calls, ['/api/v2/plugin-installations/artifacts']);
    assert.equal(stages.at(-1).phase, 'cancelled');
    assert.ok(!stages.some((value) => value.phase === 'submit'));
  } finally {
    const actual = await realpath(root),
      parent = await realpath(tmpdir()),
      delta = relative(parent, actual);
    assert.ok(delta && !isAbsolute(delta) && delta !== '..' && !delta.startsWith('..' + sep));
    await rm(actual, { recursive: true, force: true });
  }
});
