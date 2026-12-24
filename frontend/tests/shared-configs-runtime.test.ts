import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { HostContext, SharedConfigAccess, SharedConfigPublishInput } from '../src/plugin-sdk/index.ts';
import { createPluginScope } from '../src/plugins/scope.ts';
import { createSharedConfigs } from '../src/plugins/shared-configs.ts';
import { requestSharedConfigs, watchSharedConfigs } from '../src/services/api/shared-configs.ts';
import type { ApiClient } from '../src/services/api/types.ts';

const source = 'https://market.example';
const entry = { id: 'labels', version: '1.0.0', name: 'Labels', kind: 'config', source,
  details: { config_type: 'shared', revision: 'r1', schema_version: 1, schema: {} } };
const input: SharedConfigPublishInput = {
  source, id: 'labels', token: 'test-only', expectedRevision: 'r1', version: '1.0.1',
  name: 'Labels', description: 'description', schemaVersion: 1, schema: {}, content: { n: 2 },
  notes: 'notes', appliesTo: ['deviceforge'], contentFormat: 'json', visibility: 'market',
  compatibleRange: '>=1.0.0', archived: false, publisher: 'tests',
};

function fixture(t: TestContext) {
  const row = { plugin: 'browser.a', id: 'labels', source, version: '1.0.0', remote_version: null,
    sha256: '', content: {}, effective: { n: 1 }, personal: null, workspace: null, error: null,
    checked_at: 10, auto_update: true, locked: false, enabled: true, required: false, requirement: '*', schema: {} };
  const state = { auto: true, interval_secs: 300, sources: [source],
    items: [row, { ...row, plugin: 'browser.b', id: 'other', effective: { n: 7 } },
      { ...row, plugin: 'browser.b', effective: { n: 8 } }] };
  const commands: Record<string, unknown>[] = [];
  const streams: AbortSignal[] = [];
  let stream: ReadableStreamDefaultController<Uint8Array>;
  let reads = 0;
  const client: ApiClient = {
    downloadArtifact: async () => { throw new Error('unexpected download'); },
    call: async () => { throw new Error('unexpected call'); },
    request: async (request, signal) => {
      if (request.path === '/api/v2/shared-configs/events') {
        streams.push(signal);
        return new Response(new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } }));
      }
      assert.equal(request.path, '/api/v2/shared-configs');
      if (request.method === 'GET') reads++;
      else {
        const command = JSON.parse(String(request.body));
        commands.push(command);
        switch (command.action) {
          case 'unregister': state.items = state.items.filter(item => item.plugin !== command.plugin); break;
          case 'override': case 'workspace': case 'runtime':
            row.effective = command.value ?? { n: 1 };
            break;
          case 'catalog': return Response.json({ data: { entries: [entry, { ...entry, id: 'other' }], total: 2 } });
          case 'history': return Response.json({ data: { entries: [entry], total: 1 } });
          case 'fetch_version': return Response.json({ data: { entry, content: { n: 1 } } });
          case 'publish':
            if (!command.expected_revision) return Response.json({ error: {
              code: 'conflict', message: '远程版本冲突', details: { entry, content: { n: 1 } },
            } }, { status: 409 });
            return Response.json({ data: entry }, { status: 201 });
        }
      }
      return Response.json({ data: state });
    },
  };
  const runtime = createSharedConfigs(client);
  t.after(() => runtime.dispose());
  async function activate(id = 'a', config = 'labels') {
    const scope = createPluginScope({ signal: new AbortController().signal } as HostContext);
    const access = await runtime.prepare({ id, version: '1.0.0', apiVersion: 2, panels: [],
      config_subscriptions: [{ id: config, source, defaults: { n: 0 } }] }, scope);
    assert.ok(access);
    return { scope, access };
  }
  function change() { stream.enqueue(new TextEncoder().encode('event: change\r\ndata: {"revision":2}\r\n\r\n')); }
  return { runtime, activate, commands, streams, row, change, reads: () => reads, client };
}

test('register、跨插件隔离、编辑器及 unregister 生命周期', async t => {
  const f = fixture(t);
  const { scope, access } = await f.activate();
  const b = await f.activate('b', 'other');
  assert.deepEqual(f.commands[0], { action: 'register', plugin: 'browser.a',
    config_subscriptions: [{ id: 'labels', source, defaults: { n: 0 } }] });
  assert.equal(f.streams.length, 1);
  assert.deepEqual(access.get('labels'), { n: 1 });
  assert.deepEqual(b.access.get('other'), { n: 7 });
  assert.equal(access.get('other'), undefined);
  assert.equal(access.getSnapshot('other'), undefined);
  assert.equal(access.list().length, 1);
  assert.deepEqual(access.status(), { auto: true, interval_secs: 300, sources: [source],
    total: 1, error_count: 0, last_checked_at: 10 });
  assert.equal('content' in access.diagnostics()[0]!, false);
  for (const request of [access.setPersonalOverride('other', {}), access.refresh('other'),
    access.history('other'), access.fetchVersion('other', '1'), access.publish({ ...input, id: 'other' })]) {
    await assert.rejects(request, { code: 'not_subscribed' });
  }
  assert.equal(f.commands.length, 2);
  let events = 0;
  f.runtime.subscribeEditors(() => { events++; });
  const editor = () => {};
  access.registerEditor('labels', editor);
  assert.equal(f.runtime.getEditor('labels'), editor);
  assert.deepEqual(f.runtime.listEditorIds(), ['labels']);
  await scope.dispose();
  assert.deepEqual(f.commands.at(-1), { action: 'unregister', plugin: 'browser.a' });
  assert.equal(f.runtime.getEditor('labels'), undefined);
  assert.equal(events, 2);
  assert.equal(f.streams[0]?.aborted, false);
  await b.scope.dispose();
  assert.equal(f.streams[0]?.aborted, true);
});

test('SSE 补读、合并和去重，快照与 effective 同步更新', async t => {
  const f = fixture(t);
  const { access } = await f.activate();
  const values: unknown[] = [];
  let all = 0;
  access.subscribe('labels', (value, snapshot) => values.push([value, snapshot?.effective]));
  const unsubscribe = access.subscribeAll(() => { all++; });
  f.change(); f.change();
  await delay(80);
  assert.equal(f.reads(), 1);
  assert.deepEqual(values, []);
  f.row.effective = { n: 2 };
  f.change(); f.change();
  await delay(80);
  assert.deepEqual(values, [[{ n: 2 }, { n: 2 }]]);
  assert.equal(all, 1);
  await unsubscribe();
  f.row.locked = true;
  await access.refresh();
  assert.equal(values.length, 2);
  assert.equal(all, 1);
  assert.equal(access.getSnapshot('labels')?.locked, true);
  assert.deepEqual(f.runtime.snapshot().items[0], f.row);
  f.row.enabled = false;
  await access.refresh();
  assert.deepEqual(access.get('labels'), { n: 0 });
});

test('覆盖、清除、刷新、目录、历史、版本、发布及 409 详情', async t => {
  const f = fixture(t);
  const { access } = await f.activate();
  assert.deepEqual((await access.setPersonalOverride('labels', { n: 2 }))?.effective, { n: 2 });
  await access.clearPersonalOverride('labels');
  assert.equal(f.commands.at(-1)?.value, null);
  await access.setWorkspaceOverride('labels', { n: 3 });
  await access.setRuntimeOverride('labels', { n: 4 });
  await access.refresh('labels', { force: true });
  assert.deepEqual(f.commands.at(-1), { action: 'refresh', plugin: 'browser.a', id: 'labels', force: true });
  assert.deepEqual(await access.refresh(), access.list());
  assert.deepEqual(await access.catalog({ source }), { entries: [entry], total: 1 });
  assert.deepEqual((await access.history('labels', { source })).entries, [entry]);
  assert.deepEqual(await access.fetchVersion('labels', '1.0.0', { source }), { entry, content: { n: 1 } });
  assert.deepEqual(await access.publish(input), entry);
  assert.deepEqual(f.commands.map(c => c.action), ['register', 'override', 'override', 'workspace',
    'runtime', 'refresh', 'refresh', 'catalog', 'history', 'fetch_version', 'publish']);
  assert.deepEqual(f.commands.at(-1), { action: 'publish', id: 'labels', source, token: 'test-only',
    expected_revision: 'r1', version: '1.0.1', name: 'Labels', description: 'description',
    schema_version: 1, schema: {}, content: { n: 2 }, notes: 'notes', applies_to: ['deviceforge'],
    content_format: 'json', visibility: 'market', compatible_range: '>=1.0.0', archived: false, publisher: 'tests' });
  await assert.rejects(access.publish({ ...input, expectedRevision: '' }), {
    code: 'conflict', message: '远程版本冲突', conflict: { entry, content: { n: 1 } },
  });
  await assert.rejects(access.refresh(undefined, { signal: AbortSignal.abort() }), { code: 'cancelled' });
  for (const action of ['subscribe', 'unsubscribe', 'settings', 'cancel'] as const) {
    await requestSharedConfigs(f.client, new AbortController().signal,
      action === 'cancel' || action === 'settings' ? { action } : { action, plugin: 'browser.a', id: 'labels' });
  }
});

test('子 scope 撤销全部 SDK 方法并释放监听器与编辑器', async t => {
  const f = fixture(t);
  const { scope, access } = await f.activate();
  const child = createPluginScope({ ...scope.context, sharedConfigs: access });
  const api = child.context.sharedConfigs!;
  let calls = 0;
  api.subscribe('labels', () => { calls++; });
  api.subscribeAll(() => { calls++; });
  api.registerEditor('labels', () => {});
  await child.dispose();
  assert.equal(f.runtime.getEditor('labels'), undefined);
  await access.setRuntimeOverride('labels', { n: 9 });
  assert.equal(calls, 0);
  for (const key of Object.keys(access) as (keyof SharedConfigAccess)[]) {
    assert.throws(() => Reflect.apply(api[key], api, []), { code: 'plugin_unloaded' }, key);
  }
});

test('宿主观察与插件共用通知流，dispose 撤销活跃订阅且不会重复注销', async t => {
  const f = fixture(t);
  let count = 0;
  f.runtime.subscribeState(state => { count++; state.items.length = 0; });
  const { access, scope } = await f.activate();
  assert.equal(count, 1);
  assert.equal(f.runtime.snapshot().items.length, 3);
  access.registerEditor('labels', () => {});
  assert.equal(f.streams.length, 1);
  await f.runtime.dispose();
  await scope.dispose();
  assert.equal(f.streams[0]?.aborted, true);
  assert.deepEqual(f.runtime.listEditorIds(), []);
  assert.equal(f.commands.filter(command => command.action === 'unregister').length, 1);
  assert.throws(() => access.get('labels'), { code: 'cancelled' });
});

test('宿主错误码归一化，保留错误信息与详情', async t => {
  const { client } = fixture(t);
  for (const [status, raw, code] of [
    [401, 'publish_rejected', 'unauthorized'], [403, 'override_forbidden', 'forbidden'],
    [413, 'too_large', 'payload_too_large'], [503, 'unavailable', 'unavailable'],
    [400, 'invalid_source', 'invalid'],
  ] as const) {
    const request = async () => Response.json({ error: { code: raw, message: '拒绝操作', details: { id: 'labels' } } }, { status });
    await assert.rejects(requestSharedConfigs({ ...client, request }, new AbortController().signal),
      { code, message: '拒绝操作', details: { id: 'labels' } });
  }
});

test('online 重连补读，关闭后不再重连', async t => {
  const f = fixture(t);
  const target = new EventTarget();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: target });
  let reads = 0;
  const stop = watchSharedConfigs(f.client, () => { reads++; });
  try {
    await delay(0);
    target.dispatchEvent(new Event('online'));
    await delay(0);
    assert.equal(f.streams[0]?.aborted, true);
    assert.equal(reads, 2);
    stop();
    target.dispatchEvent(new Event('online'));
    assert.equal(f.streams.length, 2);
  } finally {
    stop();
    if (descriptor) Object.defineProperty(globalThis, 'window', descriptor);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
