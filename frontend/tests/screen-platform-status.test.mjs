import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

const hooks = registerCompositionStartupImports();
after(() => hooks.dispose());
const { createExtensionRegistry } = await import('../src/plugins/extensions/registry.ts');
const { DEVICE_SCREEN_SOURCES, DEVICE_TASKS_POINT, SHARED_SCREEN_SOURCES, mirrorStatusService } = await import('@deviceforge/devices/model');
const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const adapters = {};
for (const [name, folder] of Object.entries({ android: 'screen-android', ios: 'screen-ios', harmony: 'harmony' })) {
  const manifest = read('../plugins/' + folder + '/manifest.json');
  const server = read('../../backend/plugins/' + name + '-device/manifest.json');
  const { default: create } = await import('../plugins/' + folder + '/src/index.ts');
  adapters[name] = { create, manifest, server };
}
const ok = data => ({ data, logId: null });
const op = id => ({ id, title: id, input_schema: { type: 'object' } });

function fixture(t) {
  for (const key of ['VideoDecoder', 'EncodedVideoChunk']) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value: class {} });
    t.after(() => { if (previous) Object.defineProperty(globalThis, key, previous); else delete globalThis[key]; });
  }
  const registry = createExtensionRegistry(), listeners = new Set(), calls = [];
  let snapshot = { providers: [], selection: null, selected: null };
  const ref = name => ({ providerId: adapters[name].server.id, generation: 'g1', localId: 'same-id' });
  const env = { sessions: [op('plugin.mirroring.open'), op('plugin.harmony-device.mirror')],
    operations: [op('plugin.mirroring.runtime.status')], configured: true };
  const notify = () => { for (const listener of listeners) listener(snapshot); };
  function select(name) {
    const { server } = adapters[name], reference = ref(name);
    const capabilities = server.devices.capabilities.map(c => ({ ...c, operation: 'plugin.' + server.id + '.' + c.operation }));
    snapshot = { selection: reference, selected: { reference, state: 'online',
      capabilities: capabilities.filter(c => c.scope === 'device').map(c => ({ id: c.id, version: c.version, available: true })) },
      providers: [{ id: server.id, generation: reference.generation, definition: { ...server.devices, capabilities } }] };
    notify();
    return snapshot;
  }
  const job = (operation, result) => ok({ id: 'test-job', status: 'succeeded', operation, result: { result, artifacts: [] } });
  function owner(id) {
    const lifetime = new AbortController(), disposers = new Set();
    const track = release => { disposers.add(release); return release; };
    const context = registry.attach(id, 1, {
      apiVersion: 2, signal: lifetime.signal, onDispose: track, artifacts: {},
      onCleanup: () => assert.fail('状态查询不应创建会话'),
      devices: { snapshot: () => snapshot, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        async invoke(request) {
          calls.push(request.capability);
          assert.deepEqual(request, { providerId: 'harmony-device', generation: 'g1', deviceId: null, capability: 'mirror.status', version: 1, input: {} });
          return job('plugin.harmony-device.mirror.status', { ready: true, reason: null });
        } },
      transport: { async request(spec) {
        assert.deepEqual(spec, { path: '/api/v2/session-definitions' });
        calls.push('definitions');
        env.started?.resolve();
        return env.pending?.promise ?? ok({ revision: 1, sessions: env.sessions });
      } },
      async listOperations() { calls.push('operations'); return ok(env.operations); },
      async submit(operation, input) {
        calls.push(operation);
        assert.equal(operation, 'plugin.mirroring.runtime.status');
        assert.deepEqual(input, {});
        return job(operation, { available: true, version: '3.3.4', live_stream: true, recording: true, live_configured: env.configured });
      },
    }, track);
    let disposed = false;
    const dispose = async () => {
      if (disposed) return;
      disposed = true;
      lifetime.abort();
      for (const release of [...disposers].reverse()) await release();
    };
    owners.push(dispose);
    return { context, dispose };
  }
  const owners = [];
  const viewer = owner('deviceforge_devices').context;
  for (const point of [DEVICE_SCREEN_SOURCES, DEVICE_TASKS_POINT])
    viewer.extensions.points.define({ ...point, title: point.id, modes: ['append'] });
  owner('deviceforge_device_views').context.extensions.points.define({ ...SHARED_SCREEN_SOURCES, title: '分享', modes: ['append'] });
  const consumer = owner('independent_consumer').context;
  const sources = () => viewer.extensions.points.list(DEVICE_SCREEN_SOURCES).filter(c => c.state === 'active');
  const query = (input = snapshot.selection, signal = consumer.signal) => {
    const entries = sources();
    assert.equal(entries.length, 1);
    const service = mirrorStatusService(entries[0].provider.pluginId);
    return consumer.extensions.callService(service.id, service.version, input, signal);
  };
  async function enable(name) {
    const { manifest, create } = adapters[name];
    const { context, dispose } = owner(manifest.id);
    await create({ id: manifest.id, apiVersion: 2, version: manifest.version }).activate(context);
    return dispose;
  }
  t.after(async () => {
    for (const dispose of owners.reverse()) await dispose();
    assert.equal(listeners.size, 0);
    await registry.dispose();
  });
  return { query, sources, select, enable, env, calls, notify, consumer, ref };
}

for (const name of Object.keys(adapters)) test(name + ' 单独启用、完整引用、能力撤回与卸载', async t => {
  const f = fixture(t);
  const directory = f.select(name);
  const dispose = await f.enable(name);
  assert.deepEqual(f.calls, []);
  assert.equal(f.sources()[0].provider.pluginId, adapters[name].manifest.id);
  await assert.rejects(f.query({ ...directory.selection, generation: 'old' }));
  await assert.rejects(f.query({ ...directory.selection, extra: 'bad' }));
  assert.deepEqual(f.calls, []);
  assert.equal((await f.query()).data.ready, name !== 'ios');
  if (name === 'ios') assert.deepEqual(f.calls, []);
  const cap = directory.selected.capabilities.find(c => c.id === 'screenshot');
  cap.available = false; f.notify();
  assert.equal(f.sources().length, 0);
  cap.available = true; f.notify();
  assert.equal(f.sources().length, 1);
  await dispose();
  assert.equal(f.sources().length, 0);
  assert.equal(f.consumer.extensions.catalog().services.length, 0);
});

test('三端并存，同名设备切换、检查中撤销和独立卸载均不串用其他端', async t => {
  const f = fixture(t);
  const remove = await f.enable('android');
  await f.enable('ios'); await f.enable('harmony');
  f.select('android');
  assert.equal((await f.query()).data.ready, true);
  assert.deepEqual(f.calls, ['definitions', 'operations', 'plugin.mirroring.runtime.status']);
  const stale = f.sources()[0].payload;
  f.env.pending = Promise.withResolvers();
  f.env.started = Promise.withResolvers();
  const waiting = f.query();
  await f.env.started.promise;
  f.select('ios');
  await assert.rejects(waiting);
  assert.ok(stale.signal.aborted);
  assert.throws(() => stale.connect(f.consumer.signal));
  f.env.pending.resolve(ok({ revision: 1, sessions: f.env.sessions }));
  delete f.env.pending;
  assert.match((await f.query()).data.reason, /仅支持按需截图/);
  assert.equal(f.calls.length, 4);
  await remove();
  assert.equal(f.consumer.extensions.catalog().services.length, 2);
  assert.equal((await f.query()).data.ready, false);
  f.select('harmony');
  assert.equal((await f.query()).data.ready, true);
  assert.deepEqual(f.calls.slice(4), ['definitions', 'mirror.status']);
  f.select('android');
  assert.equal(f.sources().length, 0);
});

test('Android 检查中卸载，迟到的目录回执不能提交任务，也不影响 iOS', async t => {
  const f = fixture(t);
  await f.enable('ios');
  const remove = await f.enable('android');
  f.select('android');
  f.env.pending = Promise.withResolvers();
  f.env.started = Promise.withResolvers();
  const cancelled = assert.rejects(f.query());
  await f.env.started.promise;
  await remove();
  await cancelled;
  f.env.pending.resolve(ok({ revision: 1, sessions: f.env.sessions }));
  f.select('ios');
  assert.equal((await f.query()).data.ready, false);
  assert.deepEqual(f.calls, ['definitions']);
});

test('Android 缺少会话、检查操作和直播配置时分别说明原因，不打开会话', async t => {
  const f = fixture(t);
  await f.enable('android'); f.select('android');
  f.env.sessions = [];
  assert.equal((await f.query()).data.ready, false);
  f.env.sessions.push(op('plugin.mirroring.open'));
  f.env.operations = [];
  assert.equal((await f.query()).data.ready, null);
  assert.ok(!f.calls.includes('plugin.mirroring.runtime.status'));
  f.env.operations.push(op('plugin.mirroring.runtime.status'));
  f.env.configured = false;
  assert.match((await f.query()).data.reason, /scrcpy-server/);
  f.env.configured = true;
  assert.equal((await f.query()).data.ready, true);
});
