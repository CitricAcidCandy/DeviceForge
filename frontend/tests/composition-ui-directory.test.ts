import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createNamedSlotAdapter } from '../src/plugins/index.ts';
import { createFrontendRuntime } from '../src/app/runtime.ts';
import type { Dispose, HostContext, JsonValue } from '../src/plugin-sdk/index.ts';
import { deferred } from './fixtures.ts';

const ref = { id: 'host.ui-directory', version: '1' };
function object(value: JsonValue | undefined) {
  assert.ok(value !== undefined && value !== null && typeof value === 'object' && !Array.isArray(value));
  return value;
}
async function snapshot(context: HostContext) {
  assert.ok(context.services);
  return object((await context.services.call(ref, { action: 'snapshot' }, context.signal)).data);
}

test('界面目录不联网，未知槽位不冒充空的已确认目录，只允许读取', async () => {
  let calls = 0;
  const runtime = createFrontendRuntime({ baseUrl: 'http://127.0.0.1:7031', workspaceStorage: null,
    panelTarget: () => null, transport: async () => { calls++; throw new Error('不得联网'); } });
  try {
    const value = await snapshot(runtime.host);
    assert.equal(object(value.slots).known, false);
    assert.equal(object(value.ui).known, true);
    assert.equal(object(value.points).known, true);
    await assert.rejects(async () => runtime.host.services?.call(ref, { action: 'write', data: {} }, runtime.host.signal));
    assert.equal(calls, 0);
  } finally { await runtime.dispose(); }
});

test('槽位目录从真实晚注册生成，准备、撤销和同名新代均可发现且不暴露 DOM', async () => {
  const browser = new JSDOM('<!doctype html><html><body></body></html>');
  const target = browser.window.document.createElement('div');
  const adapter = await createNamedSlotAdapter([]);
  const runtime = createFrontendRuntime({ baseUrl: 'http://127.0.0.1:7031', workspaceStorage: null,
    panelTarget: () => null, slotAdapter: adapter, slotDirectory: adapter,
    transport: async () => { throw new Error('不得联网'); } });
  const rendering = deferred<Dispose>();
  let events = 0;
  const releaseListener = runtime.host.extensions?.subscribeEvent('host.ui-directory.changed', () => events++);
  try {
    const pending = adapter.define({ id: 'example.dynamic', target, modes: ['append'], renderDefault: async () => rendering.promise });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(adapter.catalog(), [{ id: 'example.dynamic', modes: ['append'], ready: false }]);
    rendering.resolve(() => {});
    const release = await pending;
    assert.equal(adapter.catalog(), adapter.catalog(), '未变化时目录引用必须稳定');
    const value = object((await snapshot(runtime.host)).slots);
    assert.equal(value.known, true);
    assert.deepEqual(value.entries, [{ id: 'example.dynamic', modes: ['append'], ready: true }]);
    assert.doesNotMatch(JSON.stringify(value), /target|ownerDocument|renderDefault/);
    assert.ok(events >= 2);
    await release();
    assert.deepEqual(adapter.catalog(), []);
    const next = await adapter.define({ id: 'example.dynamic', target, modes: ['replace'] });
    await release();
    assert.deepEqual(adapter.catalog(), [{ id: 'example.dynamic', modes: ['replace'], ready: true }]);
    await next();
    await adapter.dispose();
    assert.deepEqual(object((await snapshot(runtime.host)).slots).entries, []);
  } finally { rendering.resolve(() => {}); await releaseListener?.(); await runtime.dispose(); await adapter.dispose(); browser.window.close(); }
});

test('扩展面只读目录保留契约和逐个挂载状态，更新上下文不泄露条件或载荷', async () => {
  const browser = new JSDOM('<!doctype html><body></body>');
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'HTMLElement');
  Object.defineProperty(globalThis, 'HTMLElement', { configurable: true, value: browser.window.HTMLElement });
  const runtime = createFrontendRuntime({ baseUrl: 'http://127.0.0.1:7031', workspaceStorage: null,
    panelTarget: () => null, transport: async () => { throw new Error('不得联网'); } });
  const { host } = runtime;
  const surface = { id: 'host.directory-test', version: '1' };
  let changes = 0;
  const unsubscribe = host.extensions?.subscribeEvent('host.ui-directory.changed', () => changes++);
  try {
    const access = host.extensions?.surfaces;
    assert.ok(access?.define);
    const contextSchema = { type: 'object', properties: { mode: { type: 'string' } } };
    const accepts = [{ kind: 'action' as const, dataSchema: { type: 'object' } }];
    const requirements = [{ kind: 'permission' as const, id: 'sample.read' }];
    const definition = access.define({ ...surface, title: '目录测试', contextSchema, accepts, requirements, features: [...access.features] });
    const id = 'host.directory-test.action';
    const contribution = access.contribute({ id, surface, title: '条件操作', kind: 'action', run() {},
      data: { value: 'private-payload' }, when: [{ path: '/context/mode', equals: 'private-condition' }] });
    const layout = access.features.some((feature) => String(feature) === 'surface.layouts@1') ? 'menu' : 'toolbar';
    const mount = access.present(surface, { anchor: browser.window.document.createElement('div'), signal: host.signal,
      layout, context: { mode: 'private-context' } });
    const read = async () => {
      const directory = object((await snapshot(host)).surfaces);
      assert.equal(directory.known, true);
      assert.doesNotMatch(JSON.stringify(directory), /private-|"data"|"when"|"target"|"context"|"anchor"|"signal"|"track"/);
      return directory;
    };
    const first = await read();
    assert.ok(Array.isArray(first.definitions) && Array.isArray(first.contributions) && Array.isArray(first.presentations));
    const info = object(first.definitions.find((entry) => object(entry).id === surface.id));
    assert.deepEqual(info.contextSchema, contextSchema);
    assert.deepEqual(info.accepts, accepts);
    assert.deepEqual(info.requirements, requirements);
    assert.deepEqual(info.features, access.features);
    assert.equal(object(first.contributions[0]).state, 'active');
    assert.equal(object(first.presentations[0]).layout, layout);
    assert.deepEqual(object(first.presentations[0]).entries, [{ id, state: 'unavailable', reason: 'condition_false' }]);
    const before = changes;
    await read();
    assert.equal(changes, before, '读取不能触发目录变更');
    mount.updateContext({ mode: 'private-condition' });
    await Promise.resolve();
    assert.equal(changes, before + 1);
    const next = await read();
    assert.ok(Array.isArray(next.presentations));
    assert.deepEqual(object(next.presentations[0]).entries, [{ id, state: 'active', reason: null }]);
    await mount.dispose(); await contribution.dispose(); await definition.dispose();
    const after = await read();
    assert.deepEqual(after.presentations, []);
    assert.deepEqual(after.contributions, []);
    assert.doesNotMatch(JSON.stringify(after.definitions), /host.directory-test/);
  } finally {
    await unsubscribe?.(); await runtime.dispose(); browser.window.close();
    if (previous) Object.defineProperty(globalThis, 'HTMLElement', previous);
    else Reflect.deleteProperty(globalThis, 'HTMLElement');
  }
});

test('统一界面快照只投影公开身份，卸载撤目录，不包含目标、窗口布局、贡献数据或函数', async () => {
  const runtime = createFrontendRuntime({ baseUrl: 'http://127.0.0.1:7031', workspaceStorage: null,
    panelTarget: () => null, transport: async () => { throw new Error('不得联网'); } });
  try {
    runtime.webPlugins.register({ id: 'directory_example', trusted: true, plugin: {
      id: 'directory_example', version: '1', apiVersion: 2, panels: [], async activate(context) {
        assert.ok(context.ui && context.extensions?.points);
        context.ui.register({ workspaces: [{ id: 'directory_example.work', title: '示例工作区' }],
          views: [{ id: 'directory_example.view', title: '示例功能', mount: async () => () => {} }] });
        context.ui.open({ instanceId: 'directory_example.one', workspaceId: 'directory_example.work',
          provider: { pluginId: 'directory_example', viewId: 'directory_example.view' }, target: { secret: 'private-target-value' } });
        context.extensions.points.define({ id: 'directory_example.point', version: '1', title: '自定义区域' });
        context.extensions.points.contribute({ id: 'directory_example.item', point: { id: 'directory_example.point', version: '1' },
          data: { secret: 'private-contribution-value' }, payload: { render() {} } });
      },
    } });
    await runtime.webPlugins.load('directory_example');
    const value = await snapshot(runtime.host);
    assert.doesNotMatch(JSON.stringify(value), /private-target-value|private-contribution-value|payload|"layouts"|"mount"/);
    const ui = object(value.ui), points = object(value.points);
    assert.ok(Array.isArray(ui.instances));
    assert.equal(object(ui.instances[0]).instanceId, 'directory_example.one');
    assert.ok(Array.isArray(points.contributions));
    assert.equal(object(points.contributions[0]).state, 'active');
    await runtime.webPlugins.unload('directory_example');
    const after = await snapshot(runtime.host);
    assert.deepEqual(object(object(after.ui).catalog).views, []);
    assert.deepEqual(object(after.points).contributions, []);
    await runtime.dispose();
    await assert.rejects(async () => snapshot(runtime.host));
  } finally { await runtime.dispose(); }
});
