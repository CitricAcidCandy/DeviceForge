import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { bootstrapBundledPlugins } from '../src/bootstrap-plugins.mjs';
import { createBootstrapStatus } from '../src/bootstrap-status.mjs';
import { inside } from '../src/paths.mjs';
import { bootstrapAndAnnounce } from '../src/start.mjs';

const logId = 'bootstrap-unit-log';
const apiUrl = 'http://127.0.0.1:45999';
const response = (data, status = 200) =>
  new Response(JSON.stringify({ data, log_id: logId }), {
    status,
    headers: { 'x-deviceforge-log-id': logId, 'content-type': 'application/json' },
  });

async function fixture(context, ids = ['demo']) {
  const artifacts = await realpath(tmpdir());
  const root = await mkdtemp(join(artifacts, 'bootstrap-unit-'));
  context.after(async () => {
    const actual = await realpath(root);
    assert.ok(inside(await realpath(artifacts), actual) && actual !== (await realpath(artifacts)));
    await rm(actual, { recursive: true, force: true });
  });
  const userDirectory = join(root, 'user');
  const plugins = await Promise.all(
    ids.map(async (id) => {
      const archive = join(root, `${id}.zip`);
      await writeFile(archive, '离线上传单元夹具');
      return { id, version: '0.1.0', archive };
    }),
  );
  const statuses = [];
  const installed = new Map();
  const calls = [];
  let selected = '';
  const transport = async (url, init) => {
    calls.push({ path: url.pathname, method: init.method ?? 'GET' });
    if (url.pathname === '/api/v2/plugin-installations' && !init.method)
      return response([...installed.values()]);
    if (url.pathname === '/api/v2/plugin-installations/artifacts') {
      for await (const chunk of init.body) assert.ok(chunk.length);
      selected = url.searchParams.get('filename').replace(/\.zip$/, '');
      return response({ id: `artifact-${selected}` }, 201);
    }
    if (url.pathname === '/api/v2/plugin-installations' && init.method === 'POST') {
      assert.equal(JSON.parse(init.body).source.artifact_id, `artifact-${selected}`);
      installed.set(selected, { id: selected, enabled: true, version: '0.1.0' });
      return response(
        { id: `job-${selected}`, operation: 'installation.install', status: 'succeeded' },
        202,
      );
    }
    throw new Error(`未声明单元请求：${url.pathname}`);
  };
  return {
    root,
    userDirectory,
    plugins,
    installed,
    calls,
    transport,
    statuses,
    options: { plugins, userDirectory, apiUrl },
    context: {
      environment: {},
      transport,
      onStatus: (text) => statuses.push(text),
      pollIntervalMs: 1,
    },
  };
}

function startupContext(data) {
  return {
    ...data.context,
    backend: { child: { exitCode: null, signalCode: null }, closed: new Promise(() => {}) },
    bootstrapStatus: createBootstrapStatus(data.options.plugins),
    onReady: () => data.statuses.push('启动信息'),
  };
}

test('随附插件首装为大型依赖保留与手动安装一致的等待时间', async (context) => {
  const data = await fixture(context);
  const timeout = context.mock.method(AbortSignal, 'timeout');
  await bootstrapBundledPlugins(data.options, data.context);
  const limits = timeout.mock.calls.map(({ arguments: args }) => args[0]);
  assert.ok(limits.includes(30 * 60_000), '全量初始化保留独立期限');
  assert.ok(limits.filter((value) => value === 10 * 60_000).length >= 2, '单项和安装请求使用相同期限');
  assert.ok(!limits.includes(120_000), '避免耗时超过两分钟的正常安装被提前中断');
  assert.ok(data.installed.has('demo'));
});

test('首次安装和再次核对均在汇总后只输出一次启动信息', async (context) => {
  const data = await fixture(context);
  for (const summary of [/新安装1，保留已有0/, /新安装0，保留已有1/]) {
    data.statuses.length = 0;
    const startup = startupContext(data);
    await bootstrapAndAnnounce(data.options, startup);
    assert.equal(startup.bootstrapStatus.snapshot().state, 'complete');
    assert.match(data.statuses.at(-2), summary);
    assert.equal(data.statuses.indexOf('启动信息'), data.statuses.length - 1);
    data.installed.get('demo').status = 'dependencies_required';
  }
  assert.match(data.statuses.at(-3), /工具依赖待准备/);
});

test('无随附插件立即输出启动信息，初始化失败先提示再输出启动信息', async (context) => {
  const empty = { options: { plugins: [] }, statuses: [] };
  await bootstrapAndAnnounce(empty.options, startupContext(empty));
  assert.deepEqual(empty.statuses, ['启动信息']);

  const data = await fixture(context);
  const startup = startupContext(data);
  startup.transport = async () => response(null);
  await bootstrapAndAnnounce(data.options, startup);
  assert.equal(startup.bootstrapStatus.snapshot().state, 'failed');
  assert.match(data.statuses.at(-2), /初始化未完成.*工作台继续运行/);
  assert.equal(data.statuses.at(-1), '启动信息');
});

for (const reason of ['用户取消', '后端退出']) {
  test(`随附插件核对期间${reason}会中断请求且不输出启动信息`, async (context) => {
    const data = await fixture(context);
    const startup = startupContext(data);
    const controller = new AbortController();
    const closed = Promise.withResolvers();
    startup.backend.closed = closed.promise;
    let requestSignal;
    await bootstrapAndAnnounce(data.options, {
      ...startup,
      signal: controller.signal,
      transport: async (url, init) => {
        requestSignal = init.signal;
        if (reason === '用户取消') controller.abort();
        else closed.resolve({ code: 1 });
        throw new Error('核对中断');
      },
    });
    assert.ok(requestSignal.aborted);
    assert.equal(data.statuses.length, 1);
    assert.match(data.statuses[0], /正在核对/);
  });
}

test('普通包不触发用户目录读写或安装API', async () => {
  await bootstrapBundledPlugins(
    {},
    {
      transport: () => {
        throw new Error('不应请求');
      },
    },
  );
});

test('安装确认与落盘后才通知前端，观察器异常不改变已提交安装', async (context) => {
  const data = await fixture(context);
  const notifications = [];
  await bootstrapBundledPlugins(data.options, { ...data.context, onInstalled: ({ id }) => {
    assert.ok(data.installed.has(id));
    notifications.push(id);
    throw new Error('单元模拟观察器异常');
  } });
  assert.deepEqual(notifications, ['demo']);
  const state = JSON.parse(await readFile(join(data.userDirectory, 'bundled-plugins-state.json'), 'utf8'));
  assert.equal(state.plugins[0].state, 'installed');
});

test('复合包遇到旧独立组件只提示迁移，普通启动不上传或改配置', async (context) => {
  const data = await fixture(context, ['automation']);
  data.plugins[0].components = [
    { id: 'automation', kind: 'server' },
    { id: 'deviceforge_automation', kind: 'browser' },
  ];
  data.installed.set('deviceforge_automation', {
    id: 'deviceforge_automation', version: '0.1.0', enabled: false,
    components: [{ id: 'deviceforge_automation', kind: 'browser' }],
  });
  const transport = async (url, init) => {
    if (url.pathname.startsWith('/api/v2/plugin-packages/')) return response([]);
    return data.transport(url, init);
  };
  await bootstrapBundledPlugins(data.options, { ...data.context, transport });
  assert.equal(data.calls.some((call) => call.method !== 'GET'), false);
  assert.ok(data.statuses.some((text) => text.includes('plugin migrate automation')));
  assert.equal(data.installed.get('deviceforge_automation').enabled, false);
});

test('同发布ID旧后端独立安装也必须显式迁移，不自动补装前端', async (context) => {
  const data = await fixture(context, ['automation']);
  data.plugins[0].components = [{ id: 'automation', kind: 'server' }, { id: 'deviceforge_automation', kind: 'browser' }];
  data.installed.set('automation', { id: 'automation', enabled: true, version: '0.1.0',
    components: [{ id: 'automation', kind: 'server' }],
  });
  await bootstrapBundledPlugins(data.options, { ...data.context, transport: (url, init) =>
    url.pathname.startsWith('/api/v2/plugin-packages/') ? response([]) : data.transport(url, init),
  });
  assert.equal(data.calls.some((call) => call.method !== 'GET'), false);
  assert.ok(data.statuses.some((text) => text.includes('旧的独立安装')));
});

test('首次启动通过原离线上传安装链并持久化，重复启动零写请求', async (context) => {
  const data = await fixture(context);
  await bootstrapBundledPlugins(data.options, data.context);
  const record = JSON.parse(
    await readFile(join(data.userDirectory, 'bundled-plugins-state.json'), 'utf8'),
  );
  assert.deepEqual(record.plugins, [{ id: 'demo', state: 'installed' }]);
  assert.equal(data.calls.filter((call) => call.method === 'POST').length, 2);
  data.calls.length = 0;
  await bootstrapBundledPlugins(data.options, data.context);
  assert.deepEqual(data.calls, [{ path: '/api/v2/plugin-installations', method: 'GET' }]);
  assert.ok(data.statuses.some((text) => text.includes('新安装0，保留已有1')));
});

test('已装的新版本和停用状态不被覆盖，主动卸载后不自动装回', async (context) => {
  const data = await fixture(context);
  data.installed.set('demo', {
    id: 'demo',
    version: '9.0.0',
    enabled: false,
    configuration: '原配置',
  });
  await bootstrapBundledPlugins(data.options, data.context);
  assert.equal(data.calls.length, 1);
  assert.equal(data.installed.get('demo').enabled, false);
  assert.ok(
    data.statuses.some((text) => text.includes('9.0.0') && text.includes('不自动降级')),
  );
  data.installed.delete('demo');
  data.calls.length = 0;
  await bootstrapBundledPlugins(data.options, data.context);
  assert.equal(data.calls.length, 1);
  assert.equal(data.installed.size, 0);
  assert.ok(data.statuses.some((text) => text.includes('尊重已卸载1')));
});

const oldRevision = 'a'.repeat(64);
const newRevision = 'b'.repeat(64);

async function upgradeFixture(context, version = '0.1.0') {
  const data = await fixture(context);
  const plugin = data.plugins[0];
  plugin.revision = newRevision;
  plugin.components = [{ id: 'demo', kind: 'browser' }];
  data.installed.set('demo', {
    id: 'demo', version, revision: oldRevision, components: plugin.components,
    enabled: false, configuration: '保留配置',
  });
  const updates = [];
  const transport = async (url, init) => {
    if (url.pathname.startsWith('/api/v2/plugin-packages/')) return response([]);
    if (url.pathname === '/api/v2/plugin-installations/demo' && init.method === 'PUT') {
      updates.push(JSON.parse(init.body));
      Object.assign(data.installed.get('demo'), { revision: newRevision, version: plugin.version });
      return response({ id: 'update-job', operation: 'installation.update', status: 'succeeded' }, 202);
    }
    return data.transport(url, init);
  };
  return { ...data, updates, context: { ...data.context, transport } };
}

for (const version of ['0.1.0', '0.0.9']) {
  test(`随附修订变化时从 ${version} 原位更新，保留停用状态且再次启动不上传`, async (context) => {
    const data = await upgradeFixture(context, version);
    const notifications = [];
    const run = () => bootstrapBundledPlugins(data.options, {
      ...data.context, onInstalled: ({ id }) => notifications.push(id),
    });
    await run();
    assert.equal(data.installed.get('demo').enabled, false);
    assert.equal(data.installed.get('demo').configuration, '保留配置');
    assert.match(data.statuses.at(-1), /已更新1/);
    await run();
    assert.deepEqual(notifications, ['demo']);
    assert.equal(data.calls.filter(call => call.method !== 'GET').length, 1);
    assert.equal(data.updates.length, 1);
    assert.equal(data.updates[0].expected_revision, oldRevision);
    assert.equal(data.updates[0].source.artifact_id, 'artifact-demo');
    assert.deepEqual(Object.keys(data.updates[0]).sort(), ['expected_revision', 'source']);
  });
}

test('启动时不降级、不替换组件归属不同或缺少可核对修订的插件', async (context) => {
  const data = await upgradeFixture(context, '2.0.0');
  const current = data.installed.get('demo');
  await bootstrapBundledPlugins(data.options, data.context);
  current.version = '0.1.0';
  current.components = [...current.components, { id: 'custom', kind: 'server' }];
  await bootstrapBundledPlugins(data.options, data.context);
  current.components.pop();
  delete data.plugins[0].revision;
  await bootstrapBundledPlugins(data.options, data.context);
  assert.equal(data.calls.some(call => call.method !== 'GET'), false);
  assert.equal(data.updates.length, 0);
});

test('更新任务中断后核对原任务，不把仍在使用的旧修订当作更新成功', async (context) => {
  const data = await upgradeFixture(context);
  const notifications = [];
  let submitted = 0;
  let interrupted = true;
  const run = () => bootstrapBundledPlugins(data.options, {
    ...data.context, onInstalled: ({ id }) => notifications.push(id),
    transport: async (url, init) => {
      if (init.method === 'PUT') {
        submitted++;
        return response({ id: 'original', operation: 'installation.update', status: 'running' }, 202);
      }
      if (url.pathname === '/api/v2/jobs/original') {
        if (interrupted) throw new Error('连接中断');
        data.installed.get('demo').revision = newRevision;
        return response({ id: 'original', operation: 'installation.update', status: 'succeeded' });
      }
      return data.context.transport(url, init);
    },
  });
  await run();
  assert.deepEqual(notifications, []);
  assert.match(data.statuses.at(-1), /待核对\/失败1/);
  interrupted = false;
  await run();
  assert.deepEqual(notifications, ['demo']);
  assert.equal(submitted, 1);
  assert.match(data.statuses.at(-1), /已更新1/);
});

test('待确认的已提交任务先回读，不重放原安装POST', async (context) => {
  const data = await fixture(context);
  await mkdir(data.userDirectory);
  await writeFile(
    join(data.userDirectory, 'bundled-plugins-state.json'),
    JSON.stringify({
      format_version: 1,
      plugins: [{ id: 'demo', state: 'pending', job_id: 'original-job' }],
    }),
  );
  const transport = async (url, init) => {
    if (url.pathname === '/api/v2/jobs/original-job') {
      data.calls.push({ path: url.pathname, method: 'GET' });
      data.installed.set('demo', { id: 'demo' });
      return response({
        id: 'original-job',
        operation: 'installation.install',
        status: 'succeeded',
      });
    }
    return data.transport(url, init);
  };
  await bootstrapBundledPlugins(data.options, { ...data.context, transport });
  assert.equal(data.calls.filter((call) => call.method === 'POST').length, 0);
  assert.ok(data.calls.some((call) => call.path === '/api/v2/jobs/original-job'));
});

test('切换业务数据目录不会向新Job库读取旧安装任务', async (context) => {
  const data = await fixture(context);
  await mkdir(data.userDirectory);
  await writeFile(
    join(data.userDirectory, 'bundled-plugins-state.json'),
    JSON.stringify({
      format_version: 1,
      plugins: [
        {
          id: 'demo',
          state: 'pending',
          job_id: 'original-job',
          data_directory: join(data.root, '旧业务数据'),
        },
      ],
    }),
  );
  await bootstrapBundledPlugins(
    { ...data.options, dataDirectory: join(data.root, '新业务数据') },
    data.context,
  );
  assert.equal(data.calls.length, 1);
  assert.ok(data.statuses.some((text) => text.includes('数据目录已改变')));
});

test('待配置和待依赖均保留为已安装，不强制启用或重复安装', async (context) => {
  for (const status of ['configuration_required', 'dependencies_required']) {
    const data = await fixture(context);
    const transport = async (url, init) => {
      const reply = await data.transport(url, init);
      if (url.pathname === '/api/v2/plugin-installations' && init.method === 'POST') {
        const record = { id: 'demo', version: '0.1.0', enabled: false, status };
        data.installed.set('demo', record);
        const envelope = await reply.json();
        return response({ ...envelope.data, result: record }, 202);
      }
      return reply;
    };
    await bootstrapBundledPlugins(data.options, { ...data.context, transport });
    data.calls.length = 0;
    await bootstrapBundledPlugins(data.options, { ...data.context, transport });
    assert.equal(data.installed.get('demo').status, status);
    assert.equal(data.installed.get('demo').enabled, false);
    assert.equal(data.calls.length, 1);
    assert.ok(
      data.statuses.some((text) =>
        text.includes(status === 'configuration_required' ? '业务配置待填写' : '工具依赖待准备'),
      ),
    );
  }
});

test('任务失败但文件已提交时先回读安装记录，后续主动卸载仍受保护', async (context) => {
  const data = await fixture(context);
  const transport = async (url, init) => {
    const reply = await data.transport(url, init);
    if (url.pathname === '/api/v2/plugin-installations' && init.method === 'POST') {
      const envelope = await reply.json();
      data.installed.set('demo', { id: 'demo', status: 'dependencies_required', enabled: false });
      return response({ ...envelope.data, status: 'failed' }, 202);
    }
    return reply;
  };
  await bootstrapBundledPlugins(data.options, { ...data.context, transport });
  assert.ok(
    data.statuses.some((text) => text.includes('文件已提交') && text.includes('工具依赖待准备')),
  );
  assert.ok(data.statuses.some((text) => text.includes('待核对/失败1')));
  data.installed.delete('demo');
  data.calls.length = 0;
  await bootstrapBundledPlugins(data.options, { ...data.context, transport });
  assert.deepEqual(data.calls, [{ path: '/api/v2/plugin-installations', method: 'GET' }]);
});

test('安装列表中重复身份被拒绝，不盲目覆盖或提交任务', async (context) => {
  const data = await fixture(context);
  await assert.rejects(
    bootstrapBundledPlugins(data.options, {
      ...data.context,
      transport: async () => response([{ id: 'demo' }, { id: 'demo' }]),
    }),
    /有效安装列表/,
  );
  assert.equal(data.calls.length, 0);
});
