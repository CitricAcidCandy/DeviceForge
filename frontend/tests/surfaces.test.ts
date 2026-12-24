import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { JSDOM } from 'jsdom';
import { act } from 'react';

const browser = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/', pretendToBeVisual: true,
});
Object.defineProperty(browser.window, 'innerWidth', { configurable: true, value: 1280 });
Object.defineProperty(browser.window, 'innerHeight', { configurable: true, value: 820 });
const globals: Readonly<Record<string, unknown>> = {
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  PointerEvent: browser.window.PointerEvent,
  window: browser.window, document: browser.window.document, navigator: browser.window.navigator,
  Element: browser.window.Element, HTMLElement: browser.window.HTMLElement, Node: browser.window.Node,
  DocumentFragment: browser.window.DocumentFragment, MutationObserver: browser.window.MutationObserver,
  HTMLButtonElement: browser.window.HTMLButtonElement, Event: browser.window.Event,
  KeyboardEvent: browser.window.KeyboardEvent, CustomEvent: browser.window.CustomEvent,
  getComputedStyle: browser.window.getComputedStyle.bind(browser.window),
  requestAnimationFrame: browser.window.requestAnimationFrame.bind(browser.window),
  cancelAnimationFrame: browser.window.cancelAnimationFrame.bind(browser.window),
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const loader = registerHooks({
  load(url, context, next) {
    if (url.startsWith('file:') && new URL(url).pathname.endsWith('.tsx')) {
      return {
        shortCircuit: true, format: 'module',
        source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
          fileName: url,
          compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
        }).outputText,
      };
    }
    return next(url, context);
  },
});

const { createSurfaceRegistry } = await import('../src/plugins/surfaces/controller.ts');
const {
  chooseCell, clampFreeRect, freeCells, moveFree, moveWithin, placeInCell, placeInFreeBounds,
  preferenceFor, preferenceForFree, resizeFree, resizeWithin, TITLEBAR_HEIGHT, TITLEBAR_VISIBLE_X,
  validPreference, workspaceBounds,
} = await import('../src/plugins/surfaces/geometry.ts');
const { evaluateConditions } = await import('../src/plugins/surfaces/model.ts');
type SurfaceAccess = import('../src/plugin-sdk/index.ts').SurfaceAccess;
type SurfaceOwner = import('../src/plugins/surfaces/controller.ts').SurfaceOwner;

after(() => {
  loader.deregister();
  browser.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete (globalThis as Record<string, unknown>)[key];
  }
});

class MemoryStorage implements Storage {
  readonly data = new Map<string, string>();
  get length() { return this.data.size; }
  clear() { this.data.clear(); }
  getItem(key: string) { return this.data.get(key) ?? null; }
  key(index: number) { return [...this.data.keys()][index] ?? null; }
  removeItem(key: string) { this.data.delete(key); }
  setItem(key: string, value: string) { this.data.set(key, value); }
}

function owner(registry: ReturnType<typeof createSurfaceRegistry>, pluginId: string, generation = 1, signal?: AbortSignal): SurfaceOwner {
  void registry;
  return { pluginId, generation, signal: signal ?? new AbortController().signal, track: (dispose) => dispose };
}
function fakeRect(element: HTMLElement, x: number, y: number, width: number, height: number) {
  element.getBoundingClientRect = () => ({
    x, y, left: x, top: y, right: x + width, bottom: y + height, width, height, toJSON() { return this; },
  });
}
async function flush() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

test('扩展面几何：避让区不进入自由矩形，锚点和四向缩放保持对边', () => {
  const bounds = workspaceBounds({ width: 1200, height: 800 }, { x: 20, y: 20, width: 1160, height: 760 });
  const phone = { x: 430, y: 60, width: 300, height: 620 };
  const cells = freeCells(bounds, [phone]);
  assert.ok(cells.length >= 2);
  assert.ok(cells.every((cell) => cell.x + cell.width <= phone.x + 0.01 || cell.x >= phone.x + phone.width - 0.01 ||
    cell.y + cell.height <= phone.y + 0.01 || cell.y >= phone.y + phone.height - 0.01));
  const cell = chooseCell(cells, { width: 300, height: 360 }, { width: 220, height: 140 });
  assert.ok(cell);
  const placed = placeInCell(cell!, { width: 300, height: 360 }, 'top-right', 8, 8);
  assert.equal(placed.x + placed.width, cell!.x + cell!.width - 8);
  assert.equal(placed.y, cell!.y + 8);
  assert.deepEqual(placeInCell(cell!, { width: placed.width, height: placed.height }, 'top-right', 8, 8), placed);
  const moved = moveWithin(placed, cell!, 100000, 100000);
  assert.equal(moved.x + moved.width, cell!.x + cell!.width);
  assert.equal(moved.y + moved.height, cell!.y + cell!.height);
  const resizedWest = resizeWithin(placed, cell!, 'w', -30, 0, { width: 220, height: 140 }, { width: 500, height: 500 });
  assert.equal(resizedWest.x + resizedWest.width, placed.x + placed.width);
  assert.equal(resizedWest.width, placed.width + 30);
  const resizedSW = resizeWithin(placed, cell!, 'sw', -20, 15, { width: 220, height: 140 }, { width: 500, height: 500 });
  assert.equal(resizedSW.y, placed.y);
  assert.equal(resizedSW.width, placed.width + 20);
  assert.equal(resizedSW.height, placed.height + 15);
  const limited = resizeWithin(placed, cell!, 'e', 100000, 0, { width: 220, height: 140 }, { width: 500, height: 500 });
  assert.ok(limited.width <= 500);
  assert.equal(limited.x, placed.x);
  const pref = preferenceFor(cell!, placed);
  assert.deepEqual(placeInCell(cell!, { width: pref.width, height: pref.height }, pref.anchor, pref.dx, pref.dy), placed);
});

test('扩展面：精确同键替代、回落、恢复与不同键不合并', () => {
  const registry = createSurfaceRegistry({ storage: new MemoryStorage(), storagePrefix: 'test-resolve' });
  registry.defineHostSurface({
    id: 'host.test-tools', version: '1', title: '测试工具',
    accepts: [{ kind: 'action', dataSchema: { type: 'object', properties: { n: { type: 'number' } }, additionalProperties: false } }],
    contextSchema: { type: 'object', required: ['ready'], properties: { ready: { type: 'boolean' } } },
    features: ['surface.conditions@1', 'surface.dedupe@1', 'surface.presentation.floating@1'],
  });
  const first = owner(registry, 'acme.first');
  const second = owner(registry, 'acme.second');
  const a = registry.access(first), b = registry.access(second);
  const surface = { id: 'host.test-tools', version: '1' } as const;
  let calls = 0;
  const high = a.contribute({
    id: 'acme.first.high', surface, kind: 'action', title: 'High', key: 'shared', priority: 10,
    data: { n: 1 }, when: [{ path: '/context/ready', equals: true }], run() { calls++; },
  });
  const low = a.contribute({
    id: 'acme.first.low', surface, kind: 'action', title: 'Low fallback', key: 'shared', priority: 0,
    data: { n: 2 }, run() { calls += 10; },
  });
  b.contribute({ id: 'acme.second.same-name', surface, kind: 'action', title: 'High', data: { n: 3 }, run() { calls += 100; } });
  const active = (context: { ready: boolean }) => a.list(surface, context).filter((entry) => entry.state === 'active');
  assert.deepEqual(active({ ready: true }).map((entry) => entry.id), ['acme.first.high', 'acme.second.same-name']);
  assert.equal(a.list(surface, { ready: true }).find((entry) => entry.id === 'acme.first.low')?.state, 'suppressed');
  assert.deepEqual(active({ ready: false }).map((entry) => entry.id), ['acme.first.low', 'acme.second.same-name']);
  assert.equal(a.list(surface, { ready: true }).find((entry) => entry.id === 'acme.first.high')?.reason, null);
  high.dispose();
  assert.deepEqual(active({ ready: true }).map((entry) => entry.id), ['acme.first.low', 'acme.second.same-name']);
  assert.throws(() => a.contribute({
    id: 'acme.first.low', surface, kind: 'action', title: 'Low fallback', data: {}, run() {},
  }), /标识重复/);
  assert.throws(() => a.contribute({
    id: 'other.owner.bad', surface, kind: 'action', title: 'Bad', data: {}, run() {},
  }), /命名空间/);
  const bad = a.contribute({
    id: 'acme.first.bad-data', surface, kind: 'action', title: 'Bad data', data: { unknown: true }, run() {},
  });
  assert.equal(a.list(surface, { ready: true }).find((entry) => entry.id === 'acme.first.bad-data')?.reason, 'data_invalid');
  bad.dispose();
  assert.equal(calls, 0);
  low.dispose();
  registry.dispose();
});

test('扩展面上下文条件使用 JSON Pointer 并按值比较', () => {
  const context = { visible: true, permissions: { input: true }, capabilityKeys: ['tap@1'], labels: ['a', 'b'] };
  assert.equal(evaluateConditions([{ path: '/context/permissions/input', equals: true }], context, {}).ok, true);
  assert.equal(evaluateConditions([{ path: '/context/capabilityKeys', includes: 'tap@1' }], context, {}).ok, true);
  assert.equal(evaluateConditions([{ path: '/context/capabilityKeys', includes: 'tap@2' }], context, {}).ok, false);
  assert.equal(evaluateConditions([{ path: '/context/missing', exists: false }], context, {}).ok, true);
  assert.equal(evaluateConditions([{ path: '/context/labels', equals: ['a', 'b'] }], context, {}).ok, true);
  assert.equal(evaluateConditions([{ path: '/context/labels', notEquals: ['b', 'a'] }], context, {}).ok, true);
});

test('插件自有扩展面：他人贡献、所有者换代回落与恢复、版本与功能校验', () => {
  const registry = createSurfaceRegistry({ storage: new MemoryStorage(), storagePrefix: 'test-owner' });
  const controllerA = new AbortController();
  const a = registry.access(owner(registry, 'acme.owner', 1, controllerA.signal));
  assert.equal(typeof a.define, 'function');
  const definition = {
    id: 'acme.owner.panel', version: '1', title: '所有者的扩展面',
    accepts: [{ kind: 'action' as const, dataSchema: true }],
    contextSchema: { type: 'object', properties: { mode: { type: 'string' } } },
    features: ['surface.conditions@1', 'surface.dedupe@1', 'surface.presentation.floating@1'] as const,
  };
  assert.throws(() => a.define!({ ...definition, id: 'acme.other.panel', features: [...definition.features] }), /命名空间/);
  const handle = a.define!({ ...definition, features: [...definition.features] });
  const c = registry.access(owner(registry, 'acme.extension'));
  let invoked = 0;
  c.contribute({
    id: 'acme.extension.action', surface: handle.ref, kind: 'action', title: '扩展动作', data: {},
    when: [{ path: '/context/mode', equals: 'live' }], run() { invoked++; },
  });
  assert.equal(a.list(handle.ref, { mode: 'live' })[0]?.state, 'active');
  assert.equal(a.list(handle.ref, { mode: 'idle' })[0]?.reason, 'condition_false');
  // 所有者卸载：定义消失，其他插件贡献保留为等待，不能继续显示成可用。
  controllerA.abort();
  assert.equal(c.list(handle.ref, { mode: 'live' })[0]?.state, 'waiting');
  assert.equal(c.list(handle.ref, { mode: 'live' })[0]?.reason, 'point_missing');
  // 新代次重新开放后，原有贡献自动恢复，不需要贡献者重新登记。
  const a2 = registry.access(owner(registry, 'acme.owner', 2));
  const restored = a2.define!({ ...definition, features: [...definition.features] });
  assert.equal(restored.ref.id, handle.ref.id);
  assert.equal(a2.list(restored.ref, { mode: 'live' })[0]?.state, 'active');
  restored.dispose();
  const version2 = a2.define!({ ...definition, version: '2', features: [...definition.features] });
  assert.equal(a2.list(handle.ref, { mode: 'live' })[0]?.state, 'version_mismatch');
  version2.dispose();
  const other = registry.access(owner(registry, 'acme.extension2'));
  other.contribute({
    id: 'acme.extension2.conditional', surface: { id: 'acme.owner.plain', version: '1' }, kind: 'action', title: '条件',
    data: {}, when: [{ path: '/context/page', equals: 1 }], run() {},
  });
  const noFeatures = a2.define!({ ...definition, id: 'acme.owner.plain', version: '1', features: [] });
  assert.equal(a2.list(noFeatures.ref, { page: 1 })[0]?.reason, 'feature_unavailable');
  // 扩展面 A 与扩展面 B 都由各自所有者定义，贡献者只依赖公开引用；这就是递归组合所需机制。
  const b = registry.access(owner(registry, 'acme.middle'));
  const middle = b.define!({ ...definition, id: 'acme.middle.controls', features: [...definition.features] });
  other.contribute({
    id: 'acme.extension2.for-middle', surface: middle.ref, kind: 'action', title: '中层扩展', data: {},
    run() { invoked++; },
  });
  assert.equal(b.list(middle.ref)[0]?.state, 'active');
  assert.equal(invoked, 0);
  registry.dispose();
});

test('宿主呈现真实 DOM：工具栏、非模态浮窗、视图挂载、布局写入与复位分开', async () => {
  const storage = new MemoryStorage();
  let mounted = 0, released = 0, lastTarget: unknown = null;
  const registry = createSurfaceRegistry({
    storage, storagePrefix: 'test-dom',
    mountView: async ({ targetElement, target }) => {
      mounted++;
      const child = document.createElement('div');
      child.textContent = 'surface view';
      targetElement.append(child);
      return {
        release: async () => { released++; child.remove(); },
        setTarget: (next) => { lastTarget = next; },
      };
    },
  });
  registry.defineHostSurface({
    id: 'host.window-tools', version: '1', title: '浮窗测试',
    accepts: [{ kind: 'action', dataSchema: true }, { kind: 'view', dataSchema: true }],
    contextSchema: { type: 'object', required: ['ready'], properties: { ready: { type: 'boolean' } } },
    features: ['surface.conditions@1', 'surface.dedupe@1', 'surface.presentation.floating@1', 'surface.presentation.content-fit@1'],
  });
  registry.subscribe(() => {});
  document.body.innerHTML = '<main data-product-workspace><div id="bounds"><div id="phone"></div><div id="dock"></div><div id="anchor"></div></div></main>';
  const bounds = document.querySelector<HTMLElement>('#bounds')!;
  const phone = document.querySelector<HTMLElement>('#phone')!;
  const dock = document.querySelector<HTMLElement>('#dock')!;
  const anchor = document.querySelector<HTMLElement>('#anchor')!;
  fakeRect(bounds, 20, 20, 1240, 760);
  fakeRect(phone, 470, 60, 300, 600);
  fakeRect(dock, 510, 700, 220, 50);
  fakeRect(anchor, 1120, 30, 120, 40);
  const signal = new AbortController();
  const consumer = owner(registry, 'acme.consumer', 1, signal.signal);
  const access: SurfaceAccess = registry.access(consumer);
  let clicks = 0;
  access.contribute({
    id: 'acme.consumer.action', surface: { id: 'host.window-tools', version: '1' },
    kind: 'action', title: '执行', data: {}, icon: 'bolt', run() { clicks++; },
  });
  access.contribute({
    id: 'acme.consumer.view', surface: { id: 'host.window-tools', version: '1' },
    kind: 'view', title: '详情', data: { detail: 1 }, icon: 'activity', view: { pluginId: 'acme.view', viewId: 'acme.view.main' },
    presentation: { suggestedSize: { width: 320, height: 360 }, minimumSize: { width: 220, height: 160 }, maximumSize: { width: 480, height: 600 }, resizable: true, fit: 'content' },
  });
  registry.setViewAvailability((pluginId, viewId) => pluginId === 'acme.view' && viewId === 'acme.view.main');
  let presentation: ReturnType<SurfaceAccess['present']> | null = null;
  await act(async () => {
    presentation = access.present({ id: 'host.window-tools', version: '1' }, {
      anchor, bounds, context: { ready: true }, protectedRegions: [phone, dock], signal: signal.signal,
    });
  });
  await flush();
  const actionButton = anchor.querySelector<HTMLButtonElement>('[data-surface-contribution="acme.consumer.action"]');
  const viewButton = anchor.querySelector<HTMLButtonElement>('[data-surface-contribution="acme.consumer.view"]');
  assert.ok(actionButton && viewButton);
  await act(async () => { actionButton!.click(); });
  assert.equal(clicks, 1);
  await act(async () => { viewButton!.click(); });
  await flush();
  const windowElement = document.querySelector<HTMLElement>('[data-host-surface-window]');
  assert.ok(windowElement);
  assert.equal(windowElement!.getAttribute('role'), 'dialog');
  assert.equal(windowElement!.getAttribute('aria-modal'), 'false');
  assert.equal(mounted, 1);
  const rect = {
    x: parseFloat(windowElement!.style.left), y: parseFloat(windowElement!.style.top),
    width: parseFloat(windowElement!.style.width), height: parseFloat(windowElement!.style.height),
  };
  assert.ok(rect.x >= phone.getBoundingClientRect().right + 8 || rect.x + rect.width <= phone.getBoundingClientRect().left - 8);
  const phoneBox = phone.getBoundingClientRect();
  assert.deepEqual([phoneBox.left, phoneBox.top, phoneBox.width, phoneBox.height], [470, 60, 300, 600]);
  const windowId = windowElement!.getAttribute('data-surface-window')!;
  // 后出现的参数面板也要避让；移除后恢复位置，不重挂内容或写入偏好。
  const popup = document.createElement('div');
  popup.dataset.surfaceProtected = '';
  fakeRect(popup, 780, 20, 480, 760);
  await act(async () => { bounds.append(popup); });
  const shifted = registry.getWindow(windowId)!.rect!;
  assert.ok(shifted.x + shifted.width <= phoneBox.left - 8);
  await act(async () => popup.remove());
  assert.deepEqual(registry.getWindow(windowId)!.rect, rect);
  assert.equal(mounted, 1);
  assert.equal(storage.data.size, 0);
  // 模拟预览不写盘，完成后才保存，并且只写该工具的一条记录。
  registry.beginWindowInteraction(windowId);
  await act(async () => registry.previewWindowRect(windowId, { ...rect, x: rect.x - 20, y: rect.y + 10 }));
  assert.equal(storage.data.size, 0);
  await act(async () => registry.commitWindowRect(windowId, { ...rect, x: rect.x - 20, y: rect.y + 10 }));
  assert.equal(storage.data.size, 1);
  const savedKey = [...storage.data.keys()][0]!;
  const saved = storage.data.get(savedKey)!;
  // 仅改上下文、工具栏点击动作不会清除布局。
  await act(async () => { presentation!.updateContext({ ready: true }); });
  assert.equal(storage.data.get(savedKey), saved);
  // 恢复默认只删除本工具记录。
  const otherKey = 'deviceforge:unrelated';
  storage.setItem(otherKey, 'keep-me');
  await act(async () => { windowElement!.querySelector<HTMLButtonElement>('[aria-label="恢复默认布局"]')!.click(); });
  await flush();
  assert.equal(storage.data.has(savedKey), false);
  assert.equal(storage.getItem(otherKey), 'keep-me');
  // 收起不卸载视图；关闭才卸载和关闭窗口。
  await act(async () => { windowElement!.querySelector<HTMLButtonElement>('[aria-label="收起工具窗"]')!.click(); });
  await flush();
  assert.equal(mounted, 1);
  assert.equal(released, 0);
  const minimized = document.querySelector<HTMLElement>('[data-host-surface-window]')!;
  assert.equal(minimized.getAttribute('data-surface-window-state'), 'minimized');
  assert.equal(minimized.hidden, true);
  await act(async () => { minimized.querySelector<HTMLButtonElement>('[aria-label="关闭工具窗"]')!.click(); });
  await flush();
  assert.equal(released, 1);
  assert.equal(document.querySelector('[data-host-surface-window]'), null);
  // 视图贡献者卸载时映射消失，不能留下可点击入口或旧回调。
  const contributorSignal = new AbortController();
  const contributor = owner(registry, 'acme.view', 2, contributorSignal.signal);
  const viewAccess = registry.access(contributor);
  await act(async () => {
    viewAccess.contribute({
      id: 'acme.view.late', surface: { id: 'host.window-tools', version: '1' }, kind: 'action',
      title: 'Late', data: {}, run() { clicks += 1000; },
    });
  });
  await flush();
  assert.ok(anchor.querySelector('[data-surface-contribution="acme.view.late"]'));
  await act(async () => { contributorSignal.abort(); });
  await flush();
  assert.equal(anchor.querySelector('[data-surface-contribution="acme.view.late"]'), null);
  await act(async () => { presentation!.dispose(); registry.dispose(); });
  await flush();
});


test('新画布直接显示工具标题，同键旧入口只在新贡献撤销后接管', async () => {
  const { legacySurfaceAliases } = await import('../src/app/composition/legacy-surface-aliases.ts');
  const registry = createSurfaceRegistry({ aliases: legacySurfaceAliases });
  const host = registry.access(owner(registry, 'deviceforge_device_views'));
  const addon = registry.access(owner(registry, 'addon'));
  const surface = { id: 'deviceforge_device_views.canvas-tools', version: '1' };
  const anchor = document.createElement('div');
  anchor.setAttribute('data-device-canvas-surface', '');
  document.body.append(anchor);
  try {
    host.define!({ ...surface, title: '画布工具', accepts: [{ kind: 'action', dataSchema: true }],
      contextSchema: true, features: [...host.features] });
    const tool = { kind: 'action' as const, key: 'lua', title: 'Lua 快捷指令', icon: 'terminal', data: {}, run() {} };
    addon.contribute({ ...tool, id: 'addon.old', surface: { id: 'deviceforge_devices.canvas-tools', version: '1' } });
    const current = addon.contribute({ ...tool, id: 'addon.current', surface, priority: 10 });
    await act(async () => { host.present(surface, { anchor, signal: new AbortController().signal, context: {} }); });
    const check = (id: string) => {
      const buttons = anchor.querySelectorAll('[data-surface-contribution]');
      assert.equal(anchor.querySelector('select'), null);
      assert.equal(buttons.length, 1);
      assert.equal(buttons[0]?.getAttribute('data-surface-contribution'), id);
      assert.equal(buttons[0]?.textContent, tool.title);
      assert.equal(buttons[0]?.querySelector('span')?.firstChild?.textContent, 'Lua');
    };
    check('addon.current');
    await act(async () => { await current.dispose(); });
    check('addon.old');
  } finally {
    await act(async () => { registry.dispose(); });
    anchor.remove();
  }
});

test('业务所有者控制挂载，旧引用等待并共享新目录，菜单选择回落后保留用户偏好', async () => {
  const storage = new MemoryStorage();
  const from = { id: 'host.old-tools', version: '1' }, to = { id: 'demo.tools', version: '1' };
  const registry = createSurfaceRegistry({ storage, aliases: [{ from, to, owner: 'demo', title: '旧工具' }] });
  const host = registry.access(owner(registry, 'demo'));
  const addon = registry.access(owner(registry, 'addon'));
  const anchor = document.createElement('div');
  const signal = new AbortController().signal;
  document.body.append(anchor);
  const calls: string[] = [];
  const add = (id: string, priority: number) => addon.contribute({ id, title: id, kind: 'action', data: {},
    surface: priority ? to : from, priority, key: 'tools', run() { calls.push(id); } });
  let old = add('addon.old', 0);
  add('addon.new', 10);
  assert.equal(host.catalog().definitions.length, 0);
  assert.equal(host.list(from)[0]?.state, 'waiting');
  const definition = host.define!({ ...to, title: '工具', accepts: [{ kind: 'action', dataSchema: true }],
    contextSchema: true, features: [...host.features] });
  assert.throws(() => addon.present(to, { anchor, context: {}, signal }), /所有者/);
  assert.throws(() => host.present(to, { anchor, context: {}, layout: 'tabs', signal }), /只接受视图/);
  await act(async () => { host.present(to, { anchor, signal, context: { key: 'private-value' }, layout: 'menu' }); });
  await flush();
  assert.equal(host.list(to).find(x => x.state === 'active')?.id, 'addon.new');
  assert.doesNotMatch(JSON.stringify(host.catalog().presentations), /private-value/);
  const pick = anchor.querySelector('select')!;
  await act(async () => { pick.value = 'addon.old'; pick.dispatchEvent(new Event('change', { bubbles: true })); });
  assert.equal(storage.length, 1);
  await act(async () => anchor.querySelector<HTMLButtonElement>('[data-surface-more]')!.click());
  await act(async () => anchor.querySelector<HTMLButtonElement>('[role=menuitem]')!.click());
  assert.deepEqual(calls, ['addon.old']);
  await act(async () => { void old.dispose(); });
  assert.equal(host.list(from).find(x => x.state === 'active')?.id, 'addon.new');
  await act(async () => { old = add('addon.old', 0); });
  assert.equal(host.list(to).find(x => x.state === 'active')?.id, 'addon.old');
  await act(async () => { void definition.dispose(); });
  assert.equal(anchor.childElementCount, 0);
  assert.equal(host.list(from)[0]?.state, 'waiting');
  await act(async () => { registry.dispose(); });
  anchor.remove();
});

test('标签和内嵌可混排浮窗：独立入口不占内容行，不误挂载，撤销随当前呈现释放', async () => {
  const registry = createSurfaceRegistry({ storage: null, mountView: async ({ view, targetElement }) => {
    targetElement.textContent = view.viewId;
    return { release() {}, setTarget() {} };
  } });
  registry.setViewAvailability(() => true);
  const host = registry.access(owner(registry, 'demo'));
  const addon = registry.access(owner(registry, 'addon'));
  const surface = { id: 'demo.panels', version: '1' };
  host.define!({ ...surface, title: '附加面板', accepts: [{ kind: 'view', dataSchema: true }],
    contextSchema: true, features: [...host.features] });
  addon.contribute({ kind: 'view', surface, data: null, id: 'addon.float', title: '浮窗',
    view: { pluginId: 'addon', viewId: 'float' }, presentation: { mode: 'floating' } });
  const scope = document.createElement('div');
  scope.dataset.surfaceScope = '';
  const outlet = document.createElement('div'), anchor = document.createElement('div');
  outlet.dataset.surfaceFloatingOutlet = '';
  scope.append(outlet, anchor);
  document.body.append(scope);
  for (const layout of ['tabs', 'inline'] as const) {
    const signal = new AbortController();
    await act(async () => { host.present(surface, { layout, anchor, context: {}, signal: signal.signal }); });
    await flush();
    assert.equal(anchor.querySelector('[data-surface-layout], [data-surface-toolbar]'), null);
    assert.equal(registry.allWindows().length, 0);
    const trigger = outlet.querySelector<HTMLButtonElement>('[data-surface-contribution="addon.float"]')!;
    await act(async () => trigger.click());
    assert.equal(document.querySelector('[data-host-surface-window] [data-surface-content]')?.textContent, 'float');
    assert.equal(document.querySelectorAll('[data-surface-resize]').length, 8);
    let remove!: () => void;
    await act(async () => {
      remove = addon.contribute({ kind: 'view', surface, data: null, id: 'addon.body', title: '普通视图',
        view: { pluginId: 'addon', viewId: 'body' } }).dispose;
    });
    assert.equal(anchor.querySelectorAll('[data-surface-embedded]').length, 1);
    assert.equal(anchor.querySelectorAll('[role=tab]').length, layout === 'tabs' ? 1 : 0);
    assert.equal(outlet.querySelector('button'), trigger);
    await act(async () => { remove(); signal.abort(); });
    assert.equal(outlet.childElementCount, 0);
    assert.equal(registry.allWindows().length, 0);
  }
  await act(async () => registry.dispose());
  scope.remove();
});

test('内嵌、标签和只读覆盖层按视图生命周期切换目标，撤销后释放', async () => {
  let mounts = 0, releases = 0;
  const registry = createSurfaceRegistry({ storage: null, mountView: async request => {
    mounts++;
    const { targetElement } = request;
    targetElement.textContent = request.view.viewId;
    return { release() { releases++; }, setTarget(value) { targetElement.textContent = JSON.stringify(value); } };
  } });
  registry.setViewAvailability(() => true);
  const ownerAccess = registry.access(owner(registry, 'demo'));
  const addon = registry.access(owner(registry, 'addon'));
  const ref = { id: 'demo.result', version: '1' };
  ownerAccess.define!({ ...ref, title: '任务详情', accepts: [{ kind: 'view', dataSchema: true }],
    contextSchema: { type: 'object' }, features: [...ownerAccess.features] });
  for (const name of ['first', 'second']) addon.contribute({ kind: 'view', surface: ref, data: null,
    id: 'addon.' + name, title: name, view: { pluginId: 'addon', viewId: name } });
  for (const layout of ['tabs', 'inline', 'overlay'] as const) {
    const anchor = document.createElement('div');
    document.body.append(anchor);
    const signal = new AbortController();
    let handle!: ReturnType<SurfaceAccess['present']>;
    await act(async () => { handle = ownerAccess.present(ref, { layout, context: { id: 1 }, anchor, signal: signal.signal }); });
    await flush();
    assert.equal(anchor.querySelectorAll('[data-surface-embedded]').length, layout === 'tabs' ? 1 : 2);
    if (layout === 'tabs') {
      await act(async () => anchor.querySelectorAll<HTMLButtonElement>('[role=tab]')[1]!.click());
      assert.equal(anchor.querySelector('[role=tabpanel]')?.textContent, 'second');
    }
    if (layout === 'overlay') assert.equal(anchor.querySelector<HTMLElement>('[data-surface-embedded] > div')!.inert, true);
    const count = mounts;
    await act(async () => handle.updateContext({ id: 2 }));
    assert.match(anchor.textContent!, /"id":2/);
    assert.equal(mounts, count);
    await act(async () => signal.abort());
    assert.equal(mounts, releases);
    assert.equal(anchor.childElementCount, 0);
    anchor.remove();
  }
  assert.equal(registry.allWindows().length, 0);
  await act(async () => registry.dispose());
});


test('公开示例早于文件插件加载，真实工作区在切换产物、卸载和恢复时正确挂载', async () => {
  const { createPlatformRuntime } = await import('../src/app/platform-runtime.ts');
  const { createElement } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { defineFileSurfaces } = await import('../plugins/files/src/surfaces.ts');
  const { ArtifactSurface } = await import('../plugins/files/src/artifact-surface.ts');
  const path = '../../examples/extensions/ui/browser/index.js';
  const { default: example } = await import(path);
  const runtime = createPlatformRuntime({ baseUrl: 'http://localhost', panelTarget: () => null,
    workspaceStorage: null, transport: async () => { throw new Error('挂载预览不应访问后端'); } });
  const node = document.createElement('div');
  document.body.append(node);
  const root = createRoot(node);
  let host!: import('../src/plugin-sdk/index.ts').HostContext;
  const plugin = example({ id: 'extension_ui_demo', version: '1.0.0', apiVersion: 2 });
  runtime.webPlugins.register({ id: plugin.id, trusted: true, plugin });
  runtime.webPlugins.register({ id: 'deviceforge_files', trusted: true, plugin: {
    id: 'deviceforge_files', version: '1.0.0', apiVersion: 2, panels: [],
    async activate(context) { host = context; defineFileSurfaces(context); },
  } });
  const render = (name: string) => act(async () => {
    root.render(createElement(ArtifactSurface, { host, kind: 'preview', metadata: { id: name, filename: name,
      mediaType: 'text/plain', size: 1, createdAt: 1, sha256: '0'.repeat(64) } }));
  });
  try {
    await runtime.webPlugins.load(plugin.id);
    const ref = { id: 'deviceforge_files.artifact.preview', version: '1' };
    assert.equal(runtime.host.extensions?.surfaces?.list(ref)[0]?.state, 'waiting');
    await runtime.webPlugins.load('deviceforge_files');
    await render('first.txt'); await flush();
    assert.equal(node.querySelector('[data-extension-summary]')?.textContent, 'first.txt · text/plain');
    // 直接加载仓库已有的原始 v2 JS，未增加定位注册或修改示例产物。
    const directory = (await host.plugins!.list()).find(item => item.pluginId === plugin.id);
    const entry = directory?.locations.find(item => item.surface === ref.id);
    assert.ok(entry?.available);
    const embedded = node.querySelector<HTMLElement>('[data-surface-embedded] > div')!;
    embedded.getClientRects = () => [embedded.getBoundingClientRect()] as unknown as DOMRectList;
    let scrolled = false;
    embedded.scrollIntoView = () => { scrolled = true; };
    let pending!: ReturnType<NonNullable<typeof host.navigation>['reveal']>;
    await act(async () => {
      pending = host.navigation!.reveal({ pluginId: plugin.id, locationId: entry.locationId });
      await new Promise(resolve => setTimeout(resolve, 15));
    });
    assert.equal((await pending).code, 'revealed');
    assert.equal(scrolled, true);
    await render('next.txt'); await flush();
    assert.equal(node.querySelectorAll('[data-extension-summary]').length, 1);
    assert.equal(node.querySelector('[data-extension-summary]')?.textContent, 'next.txt · text/plain');
    await act(async () => { await runtime.webPlugins.unload(plugin.id); });
    await flush();
    assert.equal(node.childElementCount, 0);
    assert.equal(runtime.host.ui?.snapshot().instances.filter(x => x.workspaceId === 'host.surfaces').length, 0);
    await act(async () => { await runtime.webPlugins.load(plugin.id); });
    await flush();
    assert.equal(node.querySelector('[data-extension-summary]')?.textContent, 'next.txt · text/plain');
  } finally {
    await act(async () => { root.unmount(); await runtime.dispose(); });
    node.remove();
  }
});

test('三级公开示例倒序安装，中间插件撤销与重载只影响下游挂载', async () => {
  const { createPlatformRuntime } = await import('../src/app/platform-runtime.ts');
  const runtime = createPlatformRuntime({ baseUrl: 'http://localhost', panelTarget: () => null,
    workspaceStorage: null, transport: async () => { throw new Error('递归扩展不应访问后端'); } });
  const { webPlugins, host } = runtime;
  const node = document.createElement('div');
  document.body.append(node);
  const controls = { id: 'extension_middle_demo.controls', version: '1' };
  const states = () => host.extensions!.surfaces!.list(controls).map(item => item.state);
  const click = async (title: string) => {
    const button = document.querySelector<HTMLButtonElement>('[data-surface-item][aria-label="' + title + '"]');
    assert.ok(button, title);
    await act(async () => button.click());
    await flush();
  };
  const signal = new AbortController();
  try {
    for (const name of ['leaf', 'middle', 'owner']) {
      const id = 'extension_' + name + '_demo';
      const factory = (await import('../../examples/extensions/recursive-' + name + '/browser/index.js')).default;
      webPlugins.register({ id, trusted: true, plugin: factory({ id, version: '0.1.0', apiVersion: 2 }) });
      await webPlugins.load(id);
      if (name === 'leaf') assert.deepEqual(states(), ['waiting', 'waiting']);
    }
    assert.deepEqual(states(), ['active', 'active']);
    const ui = host.ui!;
    ui.open({ instanceId: 'host.test-page', workspaceId: 'host.test', visible: true, transient: true,
      provider: { pluginId: 'extension_owner_demo', viewId: 'extension_owner_demo.page' }, target: null });
    await act(async () => { await ui.mount!('host.test-page', node, signal.signal); });
    await flush();
    const page = node.querySelector('[data-extension-owner-demo]');
    assert.ok(page);
    await click('打开中层面板');
    await click('叶子视图');
    assert.ok(document.querySelector('[data-extension-leaf-demo]'));
    await act(async () => { await webPlugins.unload('extension_middle_demo'); });
    await flush();
    assert.ok(node.contains(page));
    assert.equal(document.querySelector('[data-extension-middle-demo],[data-extension-leaf-demo]'), null);
    assert.deepEqual(states(), ['waiting', 'waiting']);
    await act(async () => { await webPlugins.load('extension_middle_demo'); });
    await click('打开中层面板');
    await click('叶子视图');
    assert.equal(document.querySelectorAll('[data-extension-leaf-demo]').length, 1);
  } finally {
    await act(async () => { signal.abort(); await runtime.dispose(); });
    node.remove();
  }
});

test('自由布局几何：忽略避让区、支持边界外停靠并保证标题栏可找回与偏好往返', () => {
  const bounds = workspaceBounds({ width: 1000, height: 700 }, { x: 20, y: 20, width: 960, height: 660 });
  const initial = placeInFreeBounds(bounds, { width: 320, height: 360 }, 'top-right', 8, 8);
  assert.equal(initial.width, 320);
  assert.equal(initial.height, 360);
  // 向右下方拖出边界很远：标题栏仍必须在 bounds 内可抓回。
  const farRightBottom = moveFree(initial, bounds, 5000, 5000);
  assert.equal(farRightBottom.x, bounds.x + bounds.width - TITLEBAR_VISIBLE_X);
  assert.equal(farRightBottom.y, bounds.y + bounds.height - TITLEBAR_HEIGHT);
  // 向左上方拖出边界很远：顶边不越出 bounds.y，右部至少留出 TITLEBAR_VISIBLE_X。
  const farLeftTop = moveFree(initial, bounds, -5000, -5000);
  assert.equal(farLeftTop.x, bounds.x - initial.width + TITLEBAR_VISIBLE_X);
  assert.equal(farLeftTop.y, bounds.y);
  // 偏好往返（含负偏移）以及旧偏好无 mode 兼容。
  const pref = preferenceForFree(bounds, farRightBottom);
  assert.equal(pref.mode, 'free');
  assert.deepEqual(validPreference(pref), pref);
  assert.deepEqual(placeInFreeBounds(bounds, { width: pref.width, height: pref.height }, pref.anchor, pref.dx, pref.dy), farRightBottom);
  assert.equal(validPreference({ ...pref, mode: 'invalid' }), null);
  assert.equal(validPreference({ version: 1, anchor: 'top-right', dx: 8, dy: 8, width: 320, height: 360 })?.mode, undefined);
  // 自由缩放：北边不能越出顶部且不挤动底边，西边向左扩大不挤动右边。
  const resizedN = resizeFree(initial, bounds, 'n', 0, -5000, { width: 220, height: 140 }, { width: 600, height: 600 });
  assert.equal(resizedN.y, bounds.y);
  assert.equal(resizedN.y + resizedN.height, initial.y + initial.height);
  const resizedW = resizeFree(initial, bounds, 'w', -100, 0, { width: 220, height: 140 }, { width: 600, height: 600 });
  assert.equal(resizedW.x + resizedW.width, initial.x + initial.width);
  assert.equal(resizedW.width, initial.width + 100);
  // 视口骤缩后 clampFreeRect 仍保证标题栏可找回。
  const tinyBounds = { x: 10, y: 10, width: 200, height: 120 };
  const recovered = clampFreeRect(farRightBottom, tinyBounds);
  assert.ok(recovered.y >= tinyBounds.y && recovered.y <= tinyBounds.y + tinyBounds.height - TITLEBAR_HEIGHT);
  assert.ok(recovered.x + recovered.width > tinyBounds.x && recovered.x < tinyBounds.x + tinyBounds.width);
});

test('全局浮窗自由布局：留白不足可一键打开并停在投屏上，拖动不透传触控也不改变投屏，恢复默认回到避让', async () => {
  const storage = new MemoryStorage();
  const registry = createSurfaceRegistry({
    storage, storagePrefix: 'test-free-layout',
    mountView: async ({ targetElement }) => {
      const child = document.createElement('div');
      child.textContent = 'free view';
      targetElement.append(child);
      return { release() { child.remove(); }, setTarget() {} };
    },
  });
  registry.defineHostSurface({
    id: 'host.free-tools', version: '1', title: '自由浮窗测试',
    accepts: [{ kind: 'view', dataSchema: true }],
    contextSchema: { type: 'object' },
    features: ['surface.presentation.floating@1'],
  });
  document.body.innerHTML = '<main data-product-workspace><div id="bounds"><div id="phone"></div><div id="anchor"></div></div></main>';
  const bounds = document.querySelector<HTMLElement>('#bounds')!;
  const phone = document.querySelector<HTMLElement>('#phone')!;
  const anchor = document.querySelector<HTMLElement>('#anchor')!;
  // 手机投屏几乎占满整个活动区，留白不足以放下 220×160 的浮窗。
  fakeRect(bounds, 20, 20, 480, 620);
  fakeRect(phone, 40, 40, 440, 580);
  fakeRect(anchor, 360, 24, 120, 40);
  let phonePointerEvents = 0;
  for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
    phone.addEventListener(type, () => { phonePointerEvents++; });
  }
  const signal = new AbortController();
  const access = registry.access(owner(registry, 'acme.free', 1, signal.signal));
  access.contribute({
    id: 'acme.free.panel', surface: { id: 'host.free-tools', version: '1' },
    kind: 'view', title: '调试面板', data: {}, view: { pluginId: 'acme.free', viewId: 'panel' },
    presentation: { suggestedSize: { width: 300, height: 320 }, minimumSize: { width: 220, height: 160 }, resizable: true, fit: 'scroll' },
  });
  registry.setViewAvailability(() => true);
  let presentation: ReturnType<SurfaceAccess['present']> | null = null;
  try {
    await act(async () => {
      presentation = access.present({ id: 'host.free-tools', version: '1' }, {
        anchor, bounds, context: {}, protectedRegions: [phone], signal: signal.signal,
      });
    });
    await flush();
    const trigger = anchor.querySelector<HTMLButtonElement>('[data-surface-contribution="acme.free.panel"]')!;
    // 默认避让模式下留白不足会暂时收起，并给出“自由布局打开”按钮。
    await act(async () => { trigger.click(); });
    await flush();
    const openFreeBtn = anchor.querySelector<HTMLButtonElement>('[data-surface-open-free]');
    assert.ok(openFreeBtn, '留白不足时应提供自由布局打开入口');
    assert.equal(document.querySelector<HTMLElement>('[data-host-surface-window]')!.hidden, true);
    // 一键切换为自由布局打开：窗口立即显示在投屏上方，不改变投屏几何。
    await act(async () => { openFreeBtn!.click(); });
    await flush();
    const winEl = document.querySelector<HTMLElement>('[data-host-surface-window]')!;
    const windowId = winEl.getAttribute('data-surface-window')!;
    assert.equal(winEl.hidden, false);
    assert.equal(winEl.getAttribute('data-surface-layout-mode'), 'free');
    const phoneBoxBefore = phone.getBoundingClientRect();
    // 真实指针拖动标题栏停到投屏正中：拖动期间存在防透传遮罩，松手后持久化，手机零触控且位置尺寸不变。
    const titlebar = winEl.querySelector<HTMLElement>('[data-surface-titlebar]')!;
    const rectBeforeDrag = registry.getWindow(windowId)!.rect!;
    const makePointer = (type: string, clientX: number, clientY: number) => {
      const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
      Object.defineProperty(event, 'isPrimary', { value: true });
      Object.defineProperty(event, 'pointerId', { value: 7 });
      return event;
    };
    await act(async () => {
      titlebar.dispatchEvent(makePointer('pointerdown', rectBeforeDrag.x + 40, rectBeforeDrag.y + 20));
    });
    assert.equal(Boolean(document.querySelector('[data-surface-interaction-shield]')), true, '拖动期间应挂载防透传交互遮罩');
    await act(async () => {
      window.dispatchEvent(makePointer('pointermove', rectBeforeDrag.x - 40, rectBeforeDrag.y + 80));
    });
    await act(async () => {
      window.dispatchEvent(makePointer('pointerup', rectBeforeDrag.x - 40, rectBeforeDrag.y + 80));
    });
    await flush();
    assert.equal(Boolean(document.querySelector('[data-surface-interaction-shield]')), false);
    assert.equal(phonePointerEvents, 0);
    const rectAfterDrag = registry.getWindow(windowId)!.rect!;
    assert.equal(rectAfterDrag.x, rectBeforeDrag.x - 80);
    assert.equal(rectAfterDrag.y, rectBeforeDrag.y + 60);
    // 确认浮窗确实停在投屏矩形上，且投屏本身未变。
    const phoneBoxAfter = phone.getBoundingClientRect();
    assert.deepEqual(
      [phoneBoxAfter.left, phoneBoxAfter.top, phoneBoxAfter.width, phoneBoxAfter.height],
      [phoneBoxBefore.left, phoneBoxBefore.top, phoneBoxBefore.width, phoneBoxBefore.height],
    );
    assert.ok(rectAfterDrag.x < phoneBoxAfter.right && rectAfterDrag.x + rectAfterDrag.width > phoneBoxAfter.left);
    assert.ok(rectAfterDrag.y < phoneBoxAfter.bottom && rectAfterDrag.y + rectAfterDrag.height > phoneBoxAfter.top);
    // 关闭再重开，直接恢复为自由布局与停靠位置。
    await act(async () => { winEl.querySelector<HTMLButtonElement>('[aria-label="关闭工具窗"]')!.click(); });
    await flush();
    await act(async () => { trigger.click(); });
    await flush();
    const reopened = document.querySelector<HTMLElement>('[data-host-surface-window]')!;
    assert.equal(reopened.hidden, false);
    assert.equal(reopened.getAttribute('data-surface-layout-mode'), 'free');
    const reopenedRect = registry.getWindow(reopened.getAttribute('data-surface-window')!)!.rect!;
    assert.deepEqual(reopenedRect, rectAfterDrag);
    // 点击“恢复默认布局”清除自由布局偏好并退回避让模式。
    await act(async () => { reopened.querySelector<HTMLButtonElement>('[aria-label="恢复默认布局"]')!.click(); });
    await flush();
    assert.equal(storage.data.size, 0);
    assert.equal(reopened.getAttribute('data-surface-layout-mode'), 'avoid');
    assert.equal(reopened.hidden, true);
  } finally {
    await act(async () => { presentation?.dispose(); registry.dispose(); });
    await flush();
  }
});
