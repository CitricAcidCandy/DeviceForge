import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test, { after } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement, useRef } from 'react';
import ts from 'typescript';
import type {
  DeviceSnapshot, HostContext, JsonValue, NavigationAccess, SurfaceContribution, SurfaceDefinition,
  SurfacePresentationOptions, SurfaceRef,
} from '@deviceforge/plugin-sdk';
import type { CanvasToolItem, CanvasToolsController } from '../src/pages/devices/screen/canvas-tools-model.ts';
import { CANVAS_OVERLAY_SURFACE, CANVAS_TOOLS_SURFACE, defineCanvasSurfaces } from '../src/canvas-surfaces.ts';

const loader = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@deviceforge/devices/model') {
      return { shortCircuit: true, url: new URL('../../devices/src/contracts.ts', import.meta.url).href };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      fileName: url, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
    });
    return { shortCircuit: true, format: 'module', source: outputText };
  },
});
const dom = new JSDOM('<body></body>');
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import('react-dom/client');
const { CanvasOverlay } = await import('../src/pages/devices/screen/CanvasOverlay.tsx');
const { useCanvasHostSurface } = await import('../src/pages/devices/screen/HostedCanvasTools.tsx');
const { canUseSourceInput } = await import('../src/pages/devices/screen/canvas-tools-model.ts');
after(() => {
  loader.deregister();
  dom.window.close();
  for (const name of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT']) Reflect.deleteProperty(globalThis, name);
});

function fixture(layouts = true) {
  const definitions: SurfaceDefinition[] = [];
  const presentations: { ref: SurfaceRef; options: SurfacePresentationOptions; updates: JsonValue[]; disposed: number }[] = [];
  const contributions = new Map<string, SurfaceContribution>();
  const calls: JsonValue[] = [];
  const surfaces = {
    features: layouts ? ['surface.owner@1', 'surface.layouts@1', 'surface.presentation.floating@1'] : ['surface.owner@1'],
    define(definition: SurfaceDefinition) { definitions.push(definition); },
    present(ref: SurfaceRef, options: SurfacePresentationOptions) {
      const record = { ref, options, updates: [] as JsonValue[], disposed: 0 };
      presentations.push(record);
      return { updateContext(value: JsonValue) { record.updates.push(value); }, dispose() { record.disposed++; } };
    },
    contribute(item: SurfaceContribution) {
      if (contributions.has(item.id)) throw new Error('重复贡献');
      contributions.set(item.id, item);
      return { dispose() { contributions.delete(item.id); } };
    },
  };
  const context = { extensions: { surfaces, executeCommand: (_: string, value: JsonValue) => calls.push(value) } } as unknown as HostContext;
  defineCanvasSurfaces(context);
  return { definitions, presentations, contributions, context, calls };
}

test('画面插件定义工具与只读标注，旧版仅保留默认工具栏', () => {
  defineCanvasSurfaces({});
  const { definitions } = fixture();
  assert.deepEqual(definitions.map(d => [d.id, d.version, d.accepts.map(a => a.kind)]), [
    ['deviceforge_device_views.canvas-tools', '1', ['action', 'view']],
    ['deviceforge_device_views.canvas-overlay', '1', ['view']],
  ]);
  assert.ok(definitions[0]!.features?.includes('surface.presentation.floating@1'));
  assert.ok(!definitions[1]!.features?.includes('surface.presentation.floating@1'));
  assert.deepEqual(fixture(false).definitions, []);
});

test('标注不抢输入，仅传画布尺寸和播放状态，旋转复用挂载，取消只释放一次', async () => {
  const { context, presentations } = fixture();
  const old = fixture(false);
  const root = createRoot(document.createElement('div'));
  const lifetime = new AbortController();
  const props = { context, canvasId: 'a', signal: lifetime.signal, size: { width: 360, height: 800 }, streaming: false };
  try {
    await act(() => root.render(createElement(CanvasOverlay, { ...props, context: old.context })));
    assert.equal(old.presentations.length, 0);
    await act(() => root.render(createElement(CanvasOverlay, props)));
    const entry = presentations[0]!;
    assert.deepEqual(entry.ref, CANVAS_OVERLAY_SURFACE);
    assert.equal(entry.options.layout, 'overlay');
    assert.equal(entry.options.signal, lifetime.signal);
    assert.deepEqual(entry.options.context, { canvasId: 'a', width: 360, height: 800, streaming: false });
    const layer = entry.options.anchor.closest<HTMLElement>('[data-canvas-overlay]')!;
    assert.ok(layer.hasAttribute('inert'));
    assert.equal(layer.style.pointerEvents, 'none');
    await act(() => root.render(createElement(CanvasOverlay, { ...props, streaming: true, size: { width: 800, height: 360 } })));
    assert.equal(presentations.length, 1);
    assert.deepEqual(entry.updates, [{ canvasId: 'a', width: 800, height: 360, streaming: true }]);
    lifetime.abort();
    assert.equal(entry.disposed, 1);
  } finally { await act(() => root.unmount()); }
  assert.equal(presentations[0]?.disposed, 1);
});

const reference = { providerId: 'p', generation: '1', localId: 'd' };
test('旧画布贡献按原插件绑定宿主入口别名，不执行命令，撤销后释放', async () => {
  const { context, calls, contributions } = fixture();
  const aliases = new Map<string, string>();
  const navigation: NavigationAccess = {
    version: 1,
    async reveal() { throw new Error('定位不应递归'); },
    registerPresenter() { throw new Error('展开交给宿主工具组'); },
    bind() { throw new Error('不重复绑定 DOM'); },
    alias(source, location) {
      const key = source.pluginId + '/' + source.locationId;
      aliases.set(key, location);
      return () => { aliases.delete(key); };
    },
  };
  const lifetime = new AbortController();
  const controller = {} as CanvasToolsController;
  const items = [{ id: 'tool.key', order: 1, provider: { pluginId: 'tool', generation: 1 },
    data: { kind: 'command', commandId: 'tool.run', title: '测试', icon: 'bolt', when: 'visible' } }] as unknown as CanvasToolItem[];
  function Probe() {
    return useCanvasHostSurface({ context: { ...context, navigation }, items, controller, stage: useRef(null), reference,
      canvasId: 'test', signal: lifetime.signal, active: true, input: true, control: false, mode: 'session', streaming: true }).element;
  }
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  try {
    await act(() => root.render(createElement(Probe)));
    assert.equal(contributions.size, 1);
    assert.deepEqual([...aliases], [['tool/point:tool.key', 'surface:' + CANVAS_TOOLS_SURFACE.id + ':' + [...contributions.keys()][0]]]);
    assert.deepEqual(calls, []);
    lifetime.abort();
    assert.equal(aliases.size, 0);
  } finally { await act(() => root.unmount()); container.remove(); }
});

test('帧来源输入要求选中同一代在线设备和可写 input@1', () => {
  const cap = { id: 'input', version: 1, available: true };
  const selected = { reference, state: 'online', capabilities: [cap] };
  const declared = { ...cap, scope: 'device', access: 'write' };
  const provider = { id: 'p', generation: '1', definition: { capabilities: [declared] } };
  const snapshot = { selection: reference, selected, providers: [provider], directories: [{ provider, devices: [selected] }] } as unknown as DeviceSnapshot;
  assert.ok(canUseSourceInput(snapshot, reference));
  assert.ok(!canUseSourceInput({ ...snapshot, selection: { ...reference, generation: '2' } }, reference));
  declared.access = 'read';
  assert.ok(!canUseSourceInput(snapshot, reference));
  declared.access = 'write';
  cap.available = false;
  assert.ok(!canUseSourceInput(snapshot, reference));
  cap.available = true;
  selected.state = 'offline';
  assert.ok(!canUseSourceInput(snapshot, reference));
});

test('同一旧工具可在两块画布独立调用和撤销，失权视图拒绝旧目标', async () => {
  const { context, calls, contributions, presentations } = fixture();
  const common = { order: 1, provider: { pluginId: 'tool', generation: 1 } };
  const items = [
    { ...common, id: 'tool.key', data: { kind: 'command', commandId: 'tool.key', title: '按键', icon: 'bolt', when: 'input' } },
    { ...common, id: 'tool.view', data: { kind: 'view', viewId: 'tool.view', title: '查看', icon: 'list', when: 'visible' } },
  ] as unknown as CanvasToolItem[];
  const a = new AbortController(), b = new AbortController();
  let allowed = true;
  const controllers = ['a', 'b'].map(canvasId => ({
    current: () => allowed ? { canvasId } : null, getAccess: () => null,
  } as unknown as CanvasToolsController));
  function Probe({ index }: { index: number }) {
    const stage = useRef<HTMLDivElement>(null);
    return useCanvasHostSurface({ context, items, controller: controllers[index]!, stage, reference,
      canvasId: index ? 'b' : 'a', signal: (index ? b : a).signal, active: true,
      input: true, control: false, mode: 'session', streaming: true }).element;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(() => root.render([0, 1].map(index => createElement(Probe, { key: index, index }))));
    assert.deepEqual(presentations.map(p => [p.ref, p.options.layout]), [[CANVAS_TOOLS_SURFACE, 'toolbar'], [CANVAS_TOOLS_SURFACE, 'toolbar']]);
    assert.equal(contributions.size, 4);
    for (const item of contributions.values()) {
      assert.deepEqual(item.surface, CANVAS_TOOLS_SURFACE);
      if (item.kind !== 'action') continue;
      assert.ok(item.when?.some(c => c.path === '/context/permissions/input'));
      const scope = item.when?.find(c => c.path === '/context/canvasId');
      assert.ok(scope && 'equals' in scope);
      const input = { surface: item.surface, contributionId: item.id, context: { canvasId: scope.equals! }, data: item.data };
      await item.run(input, b.signal);
      assert.deepEqual(calls.at(-1), input.context);
    }
    assert.equal(calls.length, 2);
    a.abort();
    assert.equal(contributions.size, 2);
    allowed = false;
    const view = [...contributions.values()].find(item => item.kind === 'view')!;
    assert.throws(() => view.target!({ surface: view.surface, contributionId: view.id, context: { canvas: { canvasId: 'b' } }, data: view.data }));
  } finally { await act(() => root.unmount()); }
  assert.equal(contributions.size, 0);
  assert.ok(presentations.every(p => p.disposed === 1));
});
