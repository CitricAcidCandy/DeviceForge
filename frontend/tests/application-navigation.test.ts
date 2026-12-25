import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createPluginManager } from '../src/plugins/manager.ts';
import type { HostContext, WebPlugin } from '../src/plugin-sdk/index.ts';

function createFixture(t: test.TestContext) {
  const { window } = new JSDOM('<main></main>');
  const doc = window.document;
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true });
  const lifetime = new AbortController();
  const host = { apiVersion: 2, signal: lifetime.signal, onDispose: (fn) => fn } as HostContext;
  const root = doc.querySelector('main')!;
  const manager = createPluginManager({ host, panelTarget: () => root, componentTarget: () => root });
  let current!: HostContext;
  function register(plugin: WebPlugin) { manager.register({ id: plugin.id, plugin, trusted: true }); }
  register({ id: 'consumer', apiVersion: 2, version: '1', panels: [], async activate(ctx) { current = ctx; } });
  t.after(async () => {
    await manager.dispose();
    window.close();
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else Reflect.deleteProperty(globalThis, 'document');
  });
  return { manager, window, root, register, async load() { await manager.load('consumer'); return current; } };
}

test('功能索引：旧面板自动发现、数据行合并、隐私过滤、跨插件定位、卸载与重建', async t => {
  const { manager, register, load, root } = createFixture(t);
  const ctx = await load();
  assert.equal(ctx.plugins?.featureIndex, 1);
  let clicks = 0, changes = 0;
  const list = async () => (await ctx.plugins!.list()).find(p => p.pluginId === 'explorer')?.locations ?? [];
  const tick = () => new Promise(resolve => setTimeout(resolve, 110));
  register({ id: 'explorer', version: '1', apiVersion: 2,
    featureIndex: [{ id: 'create', type: 'button', title: '新建项目', keywords: ['create'] }],
    panels: [{ id: 'explorer.main', title: '主面板', async mount(container, host) {
      container.innerHTML = '<details><summary>项目管理</summary><button data-df-control-id="create">新建</button></details>' +
        '<input placeholder="搜索项目" value="PRIVATE"><input type="password" aria-label="PRIVATE">' +
        '<div data-df-search="off"><button>PRIVATE</button></div><button data-df-control-id="download" data-df-public="true">导出</button>' +
        '<button data-df-control-id="hidden">PRIVATE</button><div data-deviceforge-plugin="other"><button>PRIVATE</button></div>' +
        '<table><tbody>' + '<tr><td>PRIVATE</td><td><button>编辑</button><button>删除</button></td></tr>'.repeat(100) + '</tbody></table>';
      for (const b of container.querySelectorAll('button')) {
        b.onclick = () => { clicks++; };
        b.getClientRects = () => [b.getBoundingClientRect()] as unknown as DOMRectList;
      }
      host.navigation!.registerControl!({ id: 'hidden', title: 'PRIVATE', type: 'button', searchable: false });
      return () => {};
    } }] });
  await manager.load('explorer');
  const entry = (await list()).find(l => l.title === '新建项目')!;
  assert.equal(entry.source, 'static');
  assert.equal(entry.mounted, false);
  const unsubscribe = ctx.plugins!.subscribe(() => changes++);
  await manager.mount('explorer', 'explorer.main');
  const mounted = await list();
  assert.equal(mounted.filter(l => l.title === '编辑').length, 1);
  assert.equal(mounted.filter(l => l.title === '删除').length, 1);
  assert.doesNotMatch(JSON.stringify(mounted), /PRIVATE/);
  assert.equal(mounted.find(l => l.locationId === entry.locationId)?.mounted, true);
  assert.equal(mounted.filter(l => l.title === '新建').length, 0);
  const request = { pluginId: 'explorer', locationId: entry.locationId, highlight: false };
  const result = await ctx.navigation!.reveal(request);
  assert.equal(result.ok, true);
  assert.ok(result.steps?.includes('expand:details'));
  assert.equal(root.querySelector('details')?.open, true);
  ctx.navigation!.registerFeature!({ id: 'export', title: '增强导出', targets: [{pluginId: 'explorer', controlId: 'download'}] });
  const feature = (await ctx.plugins!.list()).find(p => p.pluginId === 'consumer')!.locations.find(l => l.feature)!;
  assert.equal((await ctx.navigation!.reveal({ pluginId: 'consumer', locationId: feature.locationId, highlight: false })).ok, true);
  const input = root.querySelector('input')!;
  const previous = mounted.find(l => l.title === '搜索项目')!;
  assert.equal(previous.source, 'automatic');
  input.disabled = true;
  await tick();
  assert.equal((await list()).find(l => l.locationId === previous.locationId)?.reason, 'disabled');
  input.dataset.dfSearch = 'off';
  await tick();
  assert.ok(!(await list()).some(l => l.locationId === previous.locationId));
  const report = await manager.inspectApplication('explorer');
  assert.ok(report?.function_index.merged.some(m => m.count === 100));
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE/);
  await manager.unmount('explorer', 'explorer.main');
  assert.equal((await list()).find(l => l.title === '导出')?.mounted, false);
  await manager.mount('explorer', 'explorer.main');
  assert.equal((await list()).find(l => l.title === '搜索项目')?.locationId, previous.locationId);
  await manager.unload('explorer');
  assert.deepEqual(await list(), []);
  await manager.load('explorer');
  assert.ok(!(await list()).some(l => l.source === 'automatic'));
  assert.equal(clicks, 0);
  assert.ok(changes > 0);
  await unsubscribe();
});

test('功能声明仅引用公开锚点，解析多目标、异步挂载、失效和重载；不调用业务动作', async t => {
  const { manager, register, load, root } = createFixture(t);
  const consumer = await load();
  const nav = consumer.navigation!;
  const list = async () => (await consumer.plugins!.list()).find(p => p.pluginId === 'enhancer')?.locations ?? [];
  const target = { pluginId: 'viewer', controlId: 'column.name' };
  let hasData = false, clicks = 0, scrolls = 0, updates = 0;
  let viewer!: HostContext, enhancer!: HostContext;
  consumer.plugins!.subscribe(() => updates++);
  register({ id: 'enhancer', version: '1', apiVersion: 2, panels: [], async activate(ctx) {
    enhancer = ctx;
    const api = ctx.navigation!;
    assert.equal(api.alias, undefined);
    const feature = { id: 'labels', title: '名称解析', description: '展示名称', keywords: ['名字'],
      targets: [target, { ...target, controlId: 'private' }] };
    api.registerFeature!(feature);
    assert.throws(() => api.registerFeature!(feature));
    assert.throws(() => api.registerFeature!({ ...feature, id: 'bad', targets: [target, target] }));
    assert.throws(() => api.registerFeature!({ ...feature, id: 'css', targets: [{ ...target, controlId: '#id > div' }] }));
  } });
  register({ id: 'viewer', version: '1', apiVersion: 2, panels: [], async activate(ctx) {
    viewer = ctx;
    const api = ctx.navigation!;
    api.registerControl!({ id: 'private', type: 'button', title: '内部入口' });
    api.registerControl!({ id: target.controlId, publicAnchor: true, type: 'column', title: '名称列',
      path: ['工作台', '表格'], availability: () => ({ available: hasData, reason: 'no_data' }),
      present(signal) {
        setTimeout(() => {
          if (signal.aborted) return;
          const node = root.ownerDocument.createElement('button');
          node.getClientRects = () => [node.getBoundingClientRect()] as unknown as DOMRectList;
          node.scrollIntoView = () => scrolls++;
          node.onclick = () => clicks++;
          root.append(node);
          api.bindControl!(node, target.controlId);
        }, 20);
      },
    });
  } });
  await manager.load('enhancer');
  const before = await list();
  assert.equal(before.length, 2);
  assert.equal(before[0]?.reason, 'target_not_installed');
  const request = { pluginId: 'enhancer', locationId: before[0]!.locationId, highlight: false };
  await manager.load('viewer');
  assert.equal((await nav.reveal(request)).code, 'no_data');
  assert.equal((await nav.reveal({ ...request, locationId: before[1]!.locationId })).code, 'anchor_not_found');
  assert.throws(() => enhancer.navigation!.bind(root, 'anything', 'viewer'));
  hasData = true;
  const count = updates;
  viewer.navigation!.invalidateControls!();
  const entry = (await list())[0]!;
  assert.ok(updates > count);
  assert.equal(entry.feature?.providerPluginId, 'enhancer');
  assert.equal(entry.feature?.targetPluginId, 'viewer');
  assert.ok(entry.keywords?.includes('名字'));
  assert.deepEqual(entry.path, ['工作台', '表格', '名称列']);
  assert.equal(entry.locationId, request.locationId);
  const result = await nav.reveal(request);
  assert.equal(result.ok, true);
  assert.equal(result.locationId, request.locationId);
  assert.equal(scrolls, 1);
  assert.equal(clicks, 0);
  const report = await manager.inspectApplication('consumer');
  assert.equal(report?.feature_links[0]?.mounted, true);
  assert.equal(report?.anchors.length, 1);
  assert.equal(report?.anchors[0]?.locationId, entry.feature?.targetLocationId);
  assert.doesNotMatch(JSON.stringify(report), /outerHTML|innerHTML|generation/);
  await manager.unload('viewer');
  assert.equal((await list())[0]?.reason, 'target_not_installed');
  await manager.load('viewer');
  assert.equal((await nav.reveal(request)).ok, true);
  await manager.unload('viewer');
  await manager.load('viewer');
  const pending = nav.reveal(request);
  await new Promise(resolve => setTimeout(resolve, 5));
  await manager.unload('enhancer');
  assert.equal((await pending).code, 'plugin_unloaded');
  assert.deepEqual(await list(), []);
  assert.equal((await nav.reveal(request)).ok, false);
});

test('原 v2 面板和组件无需适配：多入口、等待挂载、连续定位、卸载及同 ID 重载', async t => {
  const { manager, register, load, root } = createFixture(t);
  let commands = 0, scrolled = 0, targetAnimations = 0;
  const mount = async (node: HTMLElement) => {
    node.getClientRects = () => [node.getBoundingClientRect()] as unknown as DOMRectList;
    node.scrollIntoView = () => { scrolled++; };
    node.getBoundingClientRect = () => new node.ownerDocument.defaultView!.DOMRect(20, 40, 80, 36);
    node.animate = () => { targetAnimations++; return { cancel() {} } as Animation; };
    return () => {};
  };
  register({ id: 'legacy', version: '1', apiVersion: 2,
    panels: [{ id: 'legacy.main', title: '面板', mount }],
    contributions: {
      commands: [{ id: 'legacy.run', title: '执行', async execute() { commands++; return { data: null, logId: null }; } }],
      components: [{ id: 'legacy.entry', slot: 'host.toolbar', title: '入口', mount }],
    },
  });
  const ctx = await load();
  const nav = ctx.navigation!;
  await manager.load('legacy');
  const plugin = (await ctx.plugins!.list()).find(item => item.pluginId === 'legacy')!;
  const ids = plugin.locations.map(item => item.locationId);
  assert.deepEqual(ids.sort(), ['component:legacy.entry', 'panel:legacy.main']);
  const target = { pluginId: 'legacy', locationId: 'panel:legacy.main' };
  assert.equal((await nav.reveal({ pluginId: 'legacy' })).code, 'multiple_locations');
  assert.equal((await nav.reveal({ ...target, locationId: 'invalid' })).code, 'location_not_found');
  const pending = nav.reveal(target);
  await new Promise(resolve => setTimeout(resolve, 40));
  await manager.mount('legacy', 'legacy.main');
  assert.equal((await pending).code, 'revealed');
  await manager.mountComponent('legacy.entry');
  assert.equal((await nav.reveal({ ...target, locationId: ids[0]!, animation: 'outline' })).ok, true);
  assert.equal(scrolled, 2);
  assert.equal(targetAnimations, 0, '只动画宿主反馈层，不得动画业务节点');
  const rings = root.ownerDocument.querySelectorAll('[data-deviceforge-reveal]');
  assert.equal(rings.length, 1);
  assert.equal(rings[0]?.getAttribute('data-deviceforge-reveal'), 'outline');
  assert.equal(commands, 0);
  await manager.unmount('legacy', 'legacy.main');
  const old = nav.reveal(target);
  await new Promise(resolve => setTimeout(resolve, 40));
  await manager.unload('legacy');
  assert.equal((await old).code, 'plugin_unloaded');
  assert.equal(root.children.length, 0);
  assert.equal((await nav.reveal(target)).code, 'plugin_not_found');
  await manager.load('legacy');
  await manager.mount('legacy', 'legacy.main');
  assert.equal((await nav.reveal(target)).ok, true);
  assert.equal(manager.applicationDiagnostics('consumer')?.last_reveal?.code, 'revealed');
});

test('声明的控件跨异步父容器、折叠区定位，清理后不残留目录或业务动作', async t => {
  const { manager, register, load, root } = createFixture(t);
  const ctx = await load();
  const presented: string[] = [];
  let clicks = 0, scroll = 0, changed = 0, denied = '';
  const release = ctx.plugins!.subscribe(() => changed++);
  const doc = root.ownerDocument;
  const container = doc.createElement('section');
  const button = doc.createElement('button');
  const details = doc.createElement('details');
  button.onclick = () => { clicks++; };
  button.scrollIntoView = () => { scroll++; };
  for (const node of [button, container])
    node.getClientRects = () => [node.getBoundingClientRect()] as unknown as DOMRectList;
  register({ id: 'controls', version: '1', apiVersion: 2, panels: [], async activate(host) {
    const nav = host.navigation!;
    const parent = nav.registerControl!({ id: 'tools', type: 'tab', title: '高级工具', async present() {
      presented.push('tab');
      await new Promise(resolve => setTimeout(resolve, 15));
      root.append(container);
      nav.bindControl!(container, 'tools');
    } });
    nav.registerControl!({ id: 'sample', type: 'button', title: '持续采样', parentLocationId: parent.locationId,
      keywords: ['采集', 'sampling'], present(signal) {
        presented.push('sample');
        setTimeout(() => {
          if (signal.aborted) return;
          container.append(details);
          details.append(button);
          nav.bindControl!(button, 'sample');
        }, 30);
      } });
    denied = nav.registerControl!({ id: 'denied', type: 'switch', title: '权限', available: false, reason: 'permission_denied' }).locationId;
    assert.throws(() => nav.registerControl!({ id: 'sample', title: '重复', type: 'button' }));
  } });
  await manager.load('controls');
  const list = async () => (await ctx.plugins!.list()).find(p => p.pluginId === 'controls')?.locations ?? [];
  const entries = await list();
  const location = entries.find(l => l.title === '持续采样')!;
  assert.deepEqual(location.path, ['高级工具', '持续采样']);
  assert.deepEqual(location.keywords, ['采集', 'sampling']);
  assert.equal(location.pluginId, 'controls');
  assert.ok(!JSON.stringify(location).includes('present'));
  const request = { pluginId: 'controls', locationId: location.locationId, highlight: false };
  const result = await ctx.navigation!.reveal(request);
  assert.equal(result.code, 'revealed');
  assert.equal(result.targetType, 'button');
  assert.equal(result.mounted, true);
  assert.equal(details.open, true);
  assert.equal(scroll, 1);
  assert.equal(clicks, 0);
  assert.deepEqual(presented, ['tab', 'sample']);
  assert.equal(manager.applicationDiagnostics('consumer')?.last_reveal?.highlightState, 'disabled');
  assert.ok(!entries.some(l => l.title === '权限'));
  assert.equal((await ctx.navigation!.reveal({ ...request, locationId: denied })).code, 'permission_denied');
  await manager.unload('controls');
  assert.deepEqual(await list(), []);
  assert.ok(changed > 0);
  await manager.load('controls');
  assert.equal((await list()).find(l => l.title === '持续采样')?.locationId, location.locationId);
  await release();
});

test('应用能力跟随插件代际，热更新后旧快捷键、模态和目录句柄均不可用', async t => {
  const { manager, window, load, root } = createFixture(t);
  const ctx = await load();
  let calls = 0;
  ctx.shortcuts!.register({ id: 'open', keys: 'Mod+K', handler() { calls++; } });
  const press = () => root.dispatchEvent(new window.KeyboardEvent('keydown', {
    key: 'k', ctrlKey: true, bubbles: true, cancelable: true,
  }));
  assert.equal(press(), false);
  const overlay = await ctx.overlays!.open({ id: 'overlay', label: '示例', mount: () => () => {} });
  assert.equal(window.document.querySelectorAll('dialog').length, 1);
  await manager.unload('consumer');
  assert.equal(overlay.signal.aborted, true);
  assert.equal(window.document.querySelectorAll('dialog').length, 0);
  await assert.rejects(ctx.plugins!.list());
  assert.equal((await ctx.navigation!.reveal({ pluginId: 'consumer' })).code, 'cancelled');
  const next = await load();
  assert.equal(next.shortcuts!.list().length, 0);
  assert.equal(press(), true);
  assert.equal(calls, 1);
});

test('会话 v1：功能链接按目标授权，更新不重导航，浮层不能借用，撤销和卸载即清理', async t => {
  const { register, load, manager, window, root } = createFixture(t);
  const consumer = await load();
  let owner!: HostContext;
  let presents = 0, clicks = 0, scrolls = 0;
  const button = window.document.createElement('button');
  button.textContent = '公开入口';
  button.onclick = () => { clicks++; };
  button.scrollIntoView = () => { scrolls++; };
  button.getBoundingClientRect = () => new window.DOMRect(20, 30, 60, 40);
  button.getClientRects = () => [button.getBoundingClientRect()] as unknown as DOMRectList;
  root.append(button);
  register({ id: 'target', version: '1', apiVersion: 2, panels: [], async activate(host) {
    owner = host;
    host.navigation!.registerControl!({ id: 'public', title: '公开入口', type: 'button', publicAnchor: true,
      present() { presents++; } });
    host.navigation!.bindControl!(button, 'public');
  } });
  await manager.load('target');
  const nav = consumer.navigation!;
  assert.equal(nav.sessionVersion, 1);
  nav.registerFeature!({ id: 'guide', title: '关联功能', targets: [{ pluginId: 'target', controlId: 'public' }] });
  const locationId = (await consumer.plugins!.list()).find(p => p.pluginId === 'consumer')!.locations.find(l => l.feature)!.locationId;
  const request = { pluginId: 'consumer', locationId };
  const first = await nav.locate!(request);
  assert.equal(first.authorized, false);
  await first.highlight({ until: 'manual' });
  assert.throws(() => first.geometry(), { code: 'permission_denied' });
  assert.throws(() => first.on('focus', () => {}), { code: 'permission_denied' });
  await assert.rejects(first.overlay({ mount() {} }), { code: 'permission_denied' });
  const revoke = owner.navigation!.grantTarget!('control:public', 'consumer');
  const session = await nav.locate!(request);
  assert.equal(first.signal.aborted, true);
  await assert.rejects(first.replay(), { code: 'session_disposed' });
  assert.equal(session.authorized, true);
  const geometry = session.geometry();
  assert.equal(geometry.x, 20);
  assert.equal(geometry.visibleRect.height, 40);
  assert.ok(Object.isFrozen(geometry) && Object.isFrozen(geometry.visibleRect));
  await session.highlight({ until: 'manual', animation: [{ type: 'bounce' }] });
  await session.update({ borderWidth: 6, gradient: ['#fff', 'var(--ring)'] });
  const ring = () => window.document.querySelector<HTMLElement>('[data-deviceforge-reveal]');
  assert.equal(ring()?.style.borderWidth, '6px');
  await assert.rejects(session.update({ color: 'url(/private)' }), { code: 'invalid_options' });
  assert.equal(ring()?.style.borderWidth, '6px');
  await session.stop();
  assert.equal(ring(), null);
  await session.replay();
  assert.equal(ring()?.style.borderWidth, '6px');
  assert.deepEqual([presents, scrolls, clicks], [2, 2, 0]);
  assert.equal(consumer.overlays!.anchorVersion, 1);
  await assert.rejects(owner.overlays!.anchor!(session, { mount() {} }), { code: 'permission_denied' });
  const overlay = await consumer.overlays!.anchor!(session, { mount(node) { node.textContent = '下一步'; } });
  let calls = 0;
  session.on('focus', data => { assert.deepEqual(data, geometry); calls++; });
  button.focus();
  assert.equal(calls, 1);
  await revoke();
  assert.ok(overlay.signal.aborted && session.signal.aborted);
  assert.equal(ring(), null);
  const own = await owner.navigation!.locate!({ pluginId: 'target', locationId: 'control:public' });
  assert.equal(own.authorized, true);
  await own.highlight();
  await manager.unload('target');
  assert.ok(own.signal.aborted);
  assert.equal(ring(), null);
});
