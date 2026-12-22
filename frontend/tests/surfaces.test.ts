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
  ResizeObserver: class { observe() {} disconnect() {} },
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
  chooseCell, freeCells, moveWithin, preferenceFor, placeInCell, resizeWithin, workspaceBounds,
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
