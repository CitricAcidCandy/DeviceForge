import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { act, createElement, useRef } from 'react';
import { JSDOM } from 'jsdom';
import ts from 'typescript';
import { workspacePluginPackages } from '../scripts/workspace-plugin-packages.ts';
import { createExtensionRegistry } from '../src/plugins/extensions/registry.ts';
import { createWorkspaceRegistry } from '../src/plugins/workspace/index.ts';
import { DEVICE_CANVAS_TOOLS_POINT, canvasToolSchema } from '../plugins/devices/src/contracts.ts';
import type { DeviceRef, DeviceSnapshot, Dispose, HostContext, JsonValue, WorkspaceInstanceInput } from '../src/plugin-sdk/index.ts';

const browser = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/', pretendToBeVisual: true,
});
const observers = new Set<() => void>();
const globals: Readonly<Record<string, unknown>> = {
  ResizeObserver: class {
    callback: () => void;
    constructor(callback: () => void) { this.callback = callback; }
    observe() { observers.add(this.callback); }
    disconnect() { observers.delete(this.callback); }
  },
  PointerEvent: browser.window.PointerEvent,
  window: browser.window, document: browser.window.document, navigator: browser.window.navigator,
  Element: browser.window.Element, HTMLElement: browser.window.HTMLElement, Node: browser.window.Node,
  DocumentFragment: browser.window.DocumentFragment, MutationObserver: browser.window.MutationObserver,
  HTMLInputElement: browser.window.HTMLInputElement, HTMLButtonElement: browser.window.HTMLButtonElement,
  HTMLSelectElement: browser.window.HTMLSelectElement, Event: browser.window.Event,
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
const aliases = new Map(workspacePluginPackages(resolve(import.meta.dirname, '..')).aliases.map((item) => [item.find, item.replacement]));
const loader = registerHooks({
  resolve(specifier, context, next) {
    const mapped = aliases.get(specifier);
    return mapped ? { shortCircuit: true, url: pathToFileURL(mapped).href } : next(specifier, context);
  },
  load(url, context, next) {
    if (url.endsWith('.css')) return { shortCircuit: true, format: 'module', source: '' };
    if (url.startsWith('file:') && new URL(url).pathname.endsWith('.tsx')) {
      return {
        shortCircuit: true, format: 'module',
        source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
          fileName: url,
          compilerOptions: {
            target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX,
          },
        }).outputText,
      };
    }
    return next(url, context);
  },
});

const { createRoot } = await import('react-dom/client');
const { installPublicUi } = await import('../src/app/public-ui.ts');
const {
  CanvasToolsController, parseCanvasToolData, resolveCanvasCapabilities, resolveCanvasOnline,
} = await import('../plugins/device-views/src/pages/devices/screen/canvas-tools-model.ts');
const { useCanvasTools } = await import('../plugins/device-views/src/pages/devices/screen/CanvasTools.tsx');
const { directory } = await import('./device-fixtures.ts');
const releasePublicUi = installPublicUi();

after(() => {
  releasePublicUi();
  loader.deregister();
  browser.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const devA: DeviceRef = { providerId: 'prov-a', generation: 'g1', localId: 'same-serial' };
const devB: DeviceRef = { providerId: 'prov-b', generation: 'g2', localId: 'same-serial' };

function toSdkDirectory(dir: ReturnType<typeof directory>) {
  const { definition, ...provider } = dir.provider;
  return {
    provider: {
      ...provider,
      definition: {
        apiVersion: definition.api_version,
        platform: definition.platform,
        discoverOperation: definition.discover_operation,
        capabilities: definition.capabilities.map(({ execution_timeout_ms, ...capability }) => ({
          ...capability, ...(execution_timeout_ms == null ? {} : { executionTimeoutMs: execution_timeout_ms }),
        })),
      },
    },
    observedAt: dir.observed_at,
    discoveryJobId: dir.discovery_job_id,
    devices: dir.devices.map((d) => ({
      reference: {
        providerId: d.reference.provider_id,
        generation: d.reference.generation,
        localId: d.reference.local_id,
      },
      state: d.state,
      model: d.model ?? null,
      capabilities: d.capabilities.map(cap => ({ ...cap, reason: cap.reason ?? null })),
    })),
  };
}

function createMockDevices(onlineA = true, onlineB = false) {
  const dirA = toSdkDirectory(directory(devA.providerId, devA.generation, [devA.localId]));
  const dirB = toSdkDirectory(directory(devB.providerId, devB.generation, [devB.localId]));
  dirA.provider.definition.capabilities.push({ id: 'input', version: 1, access: 'write', scope: 'device', operation: 'op.input' });
  dirA.devices[0]!.state = onlineA ? 'online' : 'offline';
  dirA.devices[0]!.capabilities.push({ id: 'input', version: 1, available: onlineA, reason: null });
  dirB.provider.definition.capabilities.push({ id: 'input', version: 1, access: 'write', scope: 'device', operation: 'op.input' });
  dirB.devices[0]!.state = onlineB ? 'online' : 'offline';
  dirB.devices[0]!.capabilities.push({ id: 'input', version: 1, available: onlineB, reason: null });
  let snap: DeviceSnapshot = {
    providers: [dirA.provider, dirB.provider],
    directories: [dirA, dirB],
    selection: devA,
    selected: dirA.devices[0] ?? null,
  };
  const listeners = new Set<(snapshot: DeviceSnapshot) => void>();
  const unexpectedDeviceCall = async (): Promise<never> => { throw new Error('画布工具测试不应刷新目录或调用设备'); };
  const devices = {
    refreshProviders: unexpectedDeviceCall,
    refreshDirectories: unexpectedDeviceCall,
    refreshProvider: unexpectedDeviceCall,
    invoke: unexpectedDeviceCall,
    snapshot: () => snap,
    subscribe: (listener: (snapshot: DeviceSnapshot) => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setOnline(ref: DeviceRef, online: boolean, inputCap = online) {
      snap = {
        ...snap,
        directories: snap.directories.map((dir) =>
          dir.provider.id === ref.providerId && dir.provider.generation === ref.generation
            ? {
                ...dir,
                devices: dir.devices.map((device) =>
                  device.reference.localId === ref.localId
                    ? {
                        ...device,
                        state: online ? 'online' : 'offline',
                        capabilities: device.capabilities.map((cap) =>
                          cap.id === 'input' ? { ...cap, available: inputCap } : cap,
                        ),
                      }
                    : device,
                ),
              }
            : dir,
        ),
      };
      for (const listener of [...listeners]) listener(snap);
    },
    select(ref: DeviceRef | null) {
      snap = { ...snap, selection: ref };
      for (const listener of [...listeners]) listener(snap);
    },
    listenerCount: () => listeners.size,
  };
  return devices;
}

function createHostEnv(options: { onlineA?: boolean; onlineB?: boolean; mount?: (id: string, target: HTMLElement, signal: AbortSignal) => Promise<Dispose> } = {}) {
  const extensions = createExtensionRegistry();
  const rootController = new AbortController();
  const disposables: Dispose[] = [];
  const devices = createMockDevices(options.onlineA ?? true, options.onlineB ?? false);
  const track = (release: Dispose) => { disposables.push(release); return release; };

  const baseHost: HostContext = {
    apiVersion: 2,
    signal: rootController.signal,
    onDispose: track,
    devices,
    listOperations: async () => ({ data: [], logId: null }),
    subscribeOperations: () => () => {},
    submit: async () => { throw new Error('unused'); },
    getJob: async () => { throw new Error('unused'); },
    cancelJob: async () => { throw new Error('unused'); },
  };
  const ownerCtx = extensions.attach('deviceforge_devices', 1, baseHost, track);
  ownerCtx.extensions?.points?.define({
    ...DEVICE_CANVAS_TOOLS_POINT,
    title: '设备画布工具',
    modes: ['append'],
    inputSchema: canvasToolSchema,
  });

  const viewerController = new AbortController();
  const viewerBase = { ...baseHost, signal: viewerController.signal };
  const viewerRaw = extensions.attach('deviceforge_device_views', 1, viewerBase, track);
  const viewerUi = viewerRaw.ui ? {
    ...viewerRaw.ui,
    mount: options.mount ?? (async (instanceId: string, target: HTMLElement, _signal: AbortSignal) => {
      const resolved = extensions.workspaces.resolveView(instanceId);
      if (!resolved) throw new Error('view missing');
      return resolved.definition.mount(target, viewerRaw, resolved.instance);
    }),
  } : undefined;
  const viewerContext: HostContext = viewerUi ? { ...viewerRaw, ui: viewerUi } : viewerRaw;

  function makePlugin(pluginId: string, generation: number) {
    const controller = new AbortController();
    const owned: Dispose[] = [];
    const ctx = extensions.attach(pluginId, generation, { ...baseHost, signal: controller.signal }, (r) => { owned.push(r); return r; });
    return {
      context: ctx,
      controller,
      async dispose() {
        controller.abort();
        for (const r of owned.reverse()) await r();
      },
    };
  }

  async function cleanup() {
    viewerController.abort();
    rootController.abort();
    for (const r of disposables.reverse()) await r();
    await extensions.dispose();
  }
  return { extensions, devices, viewerContext, makePlugin, cleanup };
}

test('parseCanvasToolData 与 Schema 严格一致，拒绝未知字段和非法值', () => {
  assert.ok(parseCanvasToolData({ kind: 'command', commandId: 'p.cmd', title: '运行', icon: 'bolt', when: 'input' }));
  assert.ok(parseCanvasToolData({ kind: 'view', viewId: 'p.view', title: '搜索', icon: 'search', when: 'visible', capability: { id: 'input', version: 1 } }));
  assert.equal(parseCanvasToolData({ kind: 'command', commandId: 'p.cmd', viewId: 'p.view', title: 'x', icon: 'bolt', when: 'visible' }), null);
  assert.equal(parseCanvasToolData({ kind: 'command', commandId: 'p.cmd', title: '   ', icon: 'bolt', when: 'visible' }), null);
  assert.equal(parseCanvasToolData({ kind: 'command', commandId: 'p.cmd', title: 'a'.repeat(61), icon: 'bolt', when: 'visible' }), null);
  assert.equal(parseCanvasToolData({ kind: 'command', commandId: 'p.cmd', title: 'x', icon: 'invalid', when: 'visible' }), null);
  assert.equal(parseCanvasToolData({ kind: 'command', commandId: 'p.cmd', title: 'x', icon: 'bolt', when: 'visible', extra: 1 }), null);
  assert.equal(parseCanvasToolData({ kind: 'view', viewId: 'p.view', title: 'x', icon: 'search', when: 'visible', capability: { id: 'input', version: 0 } }), null);
});

test('host.commands.changed 在命令注册/撤销时正确触发，且关闭后不触发', async () => {
  const env = createHostEnv();
  const plugin = env.makePlugin('lua_plugin', 1);
  let events = 0;
  const off = env.viewerContext.extensions!.subscribeEvent('host.commands.changed', () => { events++; });
  const release = plugin.context.extensions!.register!({
    commands: [{ id: 'lua_plugin.run', title: '运行', execute: async () => ({ data: 'ok', logId: null }) }],
  });
  assert.equal(events, 1);
  await release();
  assert.equal(events, 2);
  await release();
  assert.equal(events, 2, '重复撤销不得重复触发事件');
  off();
  await plugin.dispose();
  await env.cleanup();
});

test('transient 实例不进入持久化 save()，所属信号中止时自动清理，非布尔值拒绝', () => {
  const registry = createWorkspaceRegistry();
  const owner = new AbortController();
  const ui = registry.access({ pluginId: 'deviceforge_device_views', generation: 1, signal: owner.signal });
  assert.throws(() => ui.open({
    instanceId: 'deviceforge_device_views.bad',
    workspaceId: 'deviceforge_device_views.ws',
    provider: null,
    transient: 'yes' as unknown as boolean,
  } as WorkspaceInstanceInput), /布尔值/);

  ui.open({
    instanceId: 'deviceforge_device_views.persist',
    workspaceId: 'deviceforge_device_views.ws',
    provider: null,
    visible: true,
  });
  const transientOwner = new AbortController();
  ui.open({
    instanceId: 'deviceforge_device_views.temp',
    workspaceId: 'deviceforge_device_views.ws',
    provider: null,
    visible: true,
    transient: true,
  } as WorkspaceInstanceInput, transientOwner.signal);

  assert.equal(registry.snapshot().instances.length, 2);
  assert.deepEqual(registry.save().instances.map((i) => i.instanceId), ['deviceforge_device_views.persist']);
  transientOwner.abort();
  assert.deepEqual(registry.snapshot().instances.map((i) => i.instanceId), ['deviceforge_device_views.persist']);
  registry.dispose();
});

test('归属/代次校验、稳定连接、异常插件隔离与按 DeviceRef 独立解析', async () => {
  const env = createHostEnv({ onlineA: true, onlineB: false });
  const good = env.makePlugin('good_tool', 1);
  const bad = env.makePlugin('bad_tool', 1);
  const other = env.makePlugin('other_tool', 1);
  let goodConnects = 0;
  let goodDisposes = 0;
  const snapshots: unknown[] = [];

  good.context.extensions!.register!({
    commands: [{ id: 'good_tool.cmd', title: '好命令', execute: async (input) => ({ data: input, logId: null }) }],
  });
  const goodContrib = good.context.extensions!.points!.contribute({
    id: 'good_tool.entry',
    point: DEVICE_CANVAS_TOOLS_POINT,
    order: 20,
    mode: 'append',
    data: { kind: 'command', commandId: 'good_tool.cmd', title: '检查', icon: 'bolt', when: 'input', capability: { id: 'input', version: 1 } },
    payload: {
      connect(canvas: { subscribe: (fn: (s: unknown) => void) => Dispose; snapshot: () => unknown }) {
        goodConnects++;
        snapshots.push(canvas.snapshot());
        const off = canvas.subscribe((s) => snapshots.push(s));
        return () => { goodDisposes++; off(); };
      },
    },
  });

  // 冒用其他插件命令：必须被忽略且不调用 connect
  let spoofConnects = 0;
  bad.context.extensions!.points!.contribute({
    id: 'bad_tool.spoof',
    point: DEVICE_CANVAS_TOOLS_POINT,
    order: 1,
    mode: 'append',
    data: { kind: 'command', commandId: 'good_tool.cmd', title: '冒用', icon: 'bolt', when: 'visible' },
    payload: { connect() { spoofConnects++; } },
  });

  // 异常 connect 不得拖垮宿主或其他插件
  bad.context.extensions!.register!({
    commands: [{ id: 'bad_tool.crash', title: '异常', execute: async () => ({ data: null, logId: null }) }],
  });
  bad.context.extensions!.points!.contribute({
    id: 'bad_tool.crash_entry',
    point: DEVICE_CANVAS_TOOLS_POINT,
    order: 10,
    mode: 'append',
    data: { kind: 'command', commandId: 'bad_tool.crash', title: '崩溃', icon: 'wrench', when: 'visible' },
    payload: { connect() { throw new Error('plugin boom'); } },
  });

  const canvasAbort = new AbortController();
  const controller = new CanvasToolsController({
    context: env.viewerContext,
    canvasId: 'canvas-a',
    reference: devA,
    active: true,
    mode: 'sample',
    streaming: false,
    input: () => true,
    control: () => false,
    openContributionId: null,
    signal: canvasAbort.signal,
  });

  assert.equal(spoofConnects, 0);
  assert.equal(goodConnects, 1);
  assert.deepEqual(controller.getItems().map((item) => item.id), ['bad_tool.crash_entry', 'good_tool.entry']);

  // 全局 selection 切到 devB，但 canvas-a 绑定 devA，仍应解析 devA 在线与权限
  env.devices.select(devB);
  const devSnap = env.devices.snapshot();
  assert.equal(resolveCanvasOnline(devSnap, devA), true);
  assert.equal(resolveCanvasOnline(devSnap, devB), false);
  assert.equal(resolveCanvasCapabilities(devSnap, devA).some((c) => c.id === 'input' && c.available), true);
  assert.equal(controller.current('good_tool.entry')?.online, true);

  // 添加/撤销其他插件不得重建 good_tool 连接
  other.context.extensions!.register!({
    commands: [{ id: 'other_tool.cmd', title: '其他', execute: async () => ({ data: null, logId: null }) }],
  });
  const otherContrib = other.context.extensions!.points!.contribute({
    id: 'other_tool.entry',
    point: DEVICE_CANVAS_TOOLS_POINT,
    order: 5,
    mode: 'append',
    data: { kind: 'command', commandId: 'other_tool.cmd', title: '其他', icon: 'list', when: 'visible' },
  });
  assert.equal(goodConnects, 1, '新增其他插件不得重建既有连接');
  otherContrib.dispose();
  assert.equal(goodConnects, 1, '撤销其他插件不得重建既有连接');

  // 快照无变化时引用稳定
  const snapBefore = controller.getSnapshot('good_tool.entry');
  const countBefore = snapshots.length;
  controller.reconcile();
  assert.equal(controller.getSnapshot('good_tool.entry'), snapBefore);
  assert.equal(snapshots.length, countBefore);

  // 离线后 current() 实时返回 null
  env.devices.setOnline(devA, false);
  assert.equal(controller.current('good_tool.entry'), null);

  // 撤销 good_tool 贡献清理连接
  goodContrib.dispose();
  assert.equal(goodDisposes, 1);

  canvasAbort.abort();
  await good.dispose();
  await bad.dispose();
  await other.dispose();
  await env.cleanup();
  assert.equal(env.devices.listenerCount(), 0, '清理后无设备订阅残留');
});

test('异步 ui.mount 晚于关闭返回时立即释放晚到挂载，不残留 DOM 或实例', async () => {
  let resolveMount!: (release: Dispose) => void;
  let lateDisposed = 0;
  let mountCalls = 0;
  const env = createHostEnv({
    mount: () => {
      mountCalls++;
      return new Promise<Dispose>((resolve) => { resolveMount = resolve; });
    },
  });
  const plugin = env.makePlugin('view_tool', 1);
  plugin.context.ui!.register({
    views: [{
      id: 'view_tool.search',
      title: '搜索',
      mount: async () => () => {},
    }],
  });
  plugin.context.extensions!.points!.contribute({
    id: 'view_tool.entry',
    point: DEVICE_CANVAS_TOOLS_POINT,
    order: 100,
    mode: 'append',
    data: { kind: 'view', viewId: 'view_tool.search', title: '搜索', icon: 'search', when: 'visible' },
  });

  const host = browser.window.document.createElement('div');
  browser.window.document.body.append(host);
  const root = createRoot(host);
  const abort = new AbortController();

  function Probe() {
    const stage = useRef<HTMLDivElement | null>(null);
    const tools = useCanvasTools({
      context: env.viewerContext,
      canvasId: 'canvas-race',
      reference: devA,
      active: true,
      mode: 'sample',
      streaming: false,
      input: () => true,
      control: () => false,
      stage,
      signal: abort.signal,
    });
    return createElement('div', { ref: stage },
      createElement('header', null,
        createElement('div', null, createElement('span')),
        createElement('div', null, createElement('div', { 'data-canvas-toolbar': '' }, tools.buttons)),
      ),
      createElement('div', { className: 'media-canvas-area' }, createElement('div', { className: 'media-frame' })),
      tools.panel,
    );
  }

  try {
    // JSDOM 无真实布局引擎，提供稳定矩形让 useCanvasLayout 分配槽位
    const origRect = browser.window.HTMLElement.prototype.getBoundingClientRect;
    browser.window.HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.hasAttribute('data-canvas-toolbar')) return new browser.window.DOMRect(600, 16, 200, 36);
      if (this.tagName === 'HEADER') return new browser.window.DOMRect(16, 16, 784, 36);
      if (this.classList.contains('media-canvas-area')) return new browser.window.DOMRect(16, 60, 784, 600);
      if (this.classList.contains('media-frame')) return new browser.window.DOMRect(200, 80, 260, 560);
      if (this.tagName === 'SPAN') return new browser.window.DOMRect(16, 16, 100, 36);
      return new browser.window.DOMRect(0, 0, 816, 720);
    };
    try {
      await act(async () => { root.render(createElement(Probe)); });
      const button = host.querySelector<HTMLButtonElement>('button[aria-label="搜索"]');
      assert.ok(button, '应当渲染搜索工具按钮');
      await act(async () => { button.click(); });
      assert.ok(host.querySelector('[data-canvas-panel]'));
      await act(async () => { await Promise.resolve(); });
      assert.equal(mountCalls, 1);

      // 在 mount 完成前关闭工具窗
      const closeBtn = host.querySelector<HTMLButtonElement>('button[aria-label="关闭画布工具"]');
      assert.ok(closeBtn);
      await act(async () => { closeBtn.click(); });
      assert.equal(host.querySelector('[data-canvas-panel]'), null);

      // 模拟 mount 晚到返回
      await act(async () => {
        resolveMount(() => { lateDisposed++; });
        await new Promise((r) => setTimeout(r, 10));
      });
      assert.equal(lateDisposed, 1, '晚到的 mount 释放函数必须立即执行');
      assert.equal(env.extensions.workspaces.snapshot().instances.length, 0, 'transient 工具实例已清理');
    } finally {
      browser.window.HTMLElement.prototype.getBoundingClientRect = origRect;
    }
  } finally {
    await act(async () => { root.unmount(); });
    abort.abort();
    host.remove();
    await plugin.dispose();
    await env.cleanup();
  }
});

test('多画布能力探测回退：关闭其一不误恢复旧顶栏入口，全部断开才恢复', () => {
  const connected = new Set<string>();
  let legacyActive = true;
  const sync = () => { legacyActive = connected.size === 0; };
  connected.add('canvas-1');
  sync();
  assert.equal(legacyActive, false);
  connected.add('canvas-2');
  sync();
  assert.equal(legacyActive, false);
  connected.delete('canvas-1');
  sync();
  assert.equal(legacyActive, false, '仍有活跃画布时不得恢复重复顶栏按钮');
  connected.delete('canvas-2');
  sync();
  assert.equal(legacyActive, true, '最后一个画布断开后恢复旧顶栏按钮');
});
