import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import ts from 'typescript';
import { workspacePluginPackages } from '../scripts/workspace-plugin-packages.ts';
import type { Dispose, HostContext, JsonValue, UiAccess, WorkspaceMount } from '../src/plugin-sdk/index.ts';
import { createWorkspaceRegistry } from '../src/plugins/workspace/index.ts';
import { createPointRegistry } from '../src/plugins/points/index.ts';
import { createSurfaceRegistry } from '../src/plugins/surfaces/controller.ts';
import { createOperationState } from '../src/features/operations/models/state.ts';
import type { OperationDto } from '../src/services/api/index.ts';
import type { SessionScreenSource } from '@deviceforge/business-kit/media';
import { DEVICE_SCREEN_SOURCES, deviceTarget, screenWorkbenchTarget, DEVICE_APPS_INSTANCE_ID, DEVICE_APPS_VIEW, DEVICE_SCREEN_VIEW,
  DEVICE_WORKBENCH_INSTANCE_ID, DEVICES_PLUGIN_ID } from '../plugins/devices/src/model.ts';
import { DEVICE_WORKBENCH_PANE_EVENT } from '../plugins/devices/src/model.ts';
import { directory } from './device-fixtures.ts';
import { deferred, requestUrl, signal, success } from './fixtures.ts';
import type { PluginInstallation } from '../src/features/plugin-installations/index.ts';

const browser = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/', pretendToBeVisual: true,
});
const globals: Readonly<Record<string, unknown>> = {
  NodeFilter: browser.window.NodeFilter,
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  PointerEvent: browser.window.PointerEvent,
  window: browser.window, document: browser.window.document, navigator: browser.window.navigator,
  Element: browser.window.Element, HTMLElement: browser.window.HTMLElement, Node: browser.window.Node,
  DocumentFragment: browser.window.DocumentFragment, MutationObserver: browser.window.MutationObserver,
  HTMLInputElement: browser.window.HTMLInputElement, HTMLTextAreaElement: browser.window.HTMLTextAreaElement,
  HTMLSelectElement: browser.window.HTMLSelectElement, HTMLButtonElement: browser.window.HTMLButtonElement,
  HTMLFormElement: browser.window.HTMLFormElement,
  HTMLCanvasElement: browser.window.HTMLCanvasElement, HTMLVideoElement: browser.window.HTMLVideoElement,
  Event: browser.window.Event, CustomEvent: browser.window.CustomEvent,
  localStorage: browser.window.localStorage,
  getComputedStyle: browser.window.getComputedStyle.bind(browser.window),
  requestAnimationFrame: browser.window.requestAnimationFrame.bind(browser.window),
  cancelAnimationFrame: browser.window.cancelAnimationFrame.bind(browser.window),
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals))
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
Object.defineProperty(browser.window.HTMLMediaElement.prototype, 'pause', { configurable: true, value() {} });
const aliases = new Map(workspacePluginPackages(resolve(import.meta.dirname, '..')).aliases.map((item) => [item.find, item.replacement]));
const loader = registerHooks({
  resolve(specifier, context, next) {
    const path = aliases.get(specifier);
    return path ? { shortCircuit: true, url: pathToFileURL(path).href } : next(specifier, context);
  },
  load(url, context, next) {
    if (url.endsWith('.css')) return { shortCircuit: true, format: 'module', source: '' };
    if (url.startsWith('file:') && new URL(url).pathname.endsWith('.tsx')) return {
      shortCircuit: true, format: 'module',
      source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
        fileName: url, compilerOptions: {
          target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX,
        },
      }).outputText,
    };
    return next(url, context);
  },
});
const { createRoot } = await import('react-dom/client');
const { createProductServices } = await import('../src/app/product/services.ts');
const { default: androidPlugin } = await import('../plugins/screen-android/src/index.ts');
const { default: createScreenPlugin } = await import('../plugins/device-views/src/index.ts');
const { DeviceScreen } = await import('../src/pages/devices/screen/index.tsx');
const { installationIssue } = await import('../src/pages/devices/screen/StudioStage.tsx');
const { default: createDeviceAppsPlugin } = await import('../plugins/device-apps/src/index.ts');
const { default: createDevicesPlugin } = await import('../plugins/devices/src/index.ts');
const { installPublicUi } = await import('../src/app/public-ui.ts');

const first = { providerId: 'first-provider', generation: 'g1', localId: 'same-id' };
const second = { providerId: 'second-provider', generation: 'g2', localId: 'same-id' };
async function fixture(appsMount?: WorkspaceMount, inputAvailable = false, packagesAvailable = false) {
  const requests: { path: string; method: string }[] = [];
  const actions: unknown[] = [];
  const observed = [directory(first.providerId, first.generation, [first.localId]),
    directory(second.providerId, second.generation, [second.localId])];
  for (const entry of observed) {
    entry.provider.definition.capabilities.push({ id: 'input', version: 1, access: 'write', scope: 'device', operation: 'plugin.android-device.input' });
    entry.devices[0]!.capabilities.push({ id: 'input', version: 1, available: inputAvailable, reason: inputAvailable ? null : '未启用输入' });
    entry.provider.definition.platform = 'android';
    if (packagesAvailable) {
      entry.provider.definition.capabilities.push({ id: 'packages', version: 1, access: 'read', scope: 'device', operation: 'plugin.android-device.packages' });
      entry.devices[0]!.capabilities.push({ id: 'packages', version: 1, available: true, reason: null });
    }
    entry.provider.definition.capabilities.push({ id: 'screenshot', version: 1, access: 'write', scope: 'device', operation: 'plugin.android-device.screenshot' });
    entry.devices[0]!.capabilities.push({ id: 'screenshot', version: 1, available: true, reason: null });
  }
  const services = createProductServices({
    baseUrl: 'http://localhost:7031', panelTarget: () => null,
    transport: async (input, init) => {
      const path = requestUrl(input).pathname;
      requests.push({ path, method: init?.method ?? 'GET' });
      if (path === '/api/v2/device-actions') {
        actions.push(await new Request(input, init).json());
        throw new Error('device action intercepted');
      }
      if (path === '/api/v2/device-providers') return success(observed.map((item) => item.provider));
      if (path === '/api/v2/devices') return success(observed);
      if (path === '/api/v2/plugin-installations') return success([]);
      if (path === '/api/v2/session-definitions') return success({ revision: 1, sessions: [] });
      if (path === '/api/v2/plugins/mirroring/recovery') return success({
        id: 'mirroring', generation: 'm1', supported: true,
        cleanup_failed: false, recovering: false, last_report: null,
      });
      throw new Error(`本单元不允许该请求：${path}`);
    },
  });
  await services.runtime.devices.refreshProviders(signal());
  await services.runtime.devices.refreshDirectories(signal());
  services.runtime.devices.select(first);
  const owner = new AbortController();
  let appsOwner = new AbortController();
  const releases: Dispose[] = [];
  const registry = createWorkspaceRegistry();
  const points = createPointRegistry();
  const surfaces = createSurfaceRegistry({ storage: null });
  let directoryContext: HostContext | undefined;
  const baseExtensions = (() => {
    const value = services.runtime.host.extensions;
    assert.ok(value);
    return value;
  })();
  function extensions(pluginId: string, generation: number, signal: AbortSignal) {
    const scope = { pluginId, generation, signal, track: (release: Dispose) => release };
    return { ...baseExtensions, points: points.access(scope), surfaces: surfaces.access(scope) };
  }
  const context: HostContext = {
    ...services.runtime.host,
    signal: owner.signal,
    ui: access(DEVICE_SCREEN_VIEW.pluginId, 1, owner),
    extensions: extensions(DEVICE_SCREEN_VIEW.pluginId, 1, owner.signal),
    onDispose: (release) => { releases.push(release); return release; },
  };
  const bridge = createScreenPlugin({ id: DEVICE_SCREEN_VIEW.pluginId, version: '0.1.1', apiVersion: 2 });
  assert.ok(bridge.activate);
  await bridge.activate(context);
  const pointOwner = extensions(DEVICES_PLUGIN_ID, 1, owner.signal).points;
  const releasePoint = pointOwner.define({ id: 'deviceforge_devices.screen-sources', version: '1', title: '画面', modes: ['append'] });
  const androidOwner = new AbortController();
  const activateAndroid = async (controller: AbortController, generation: number) => {
    const id = 'deviceforge_screen_android';
    const adapter = androidPlugin({ id, version: '0.1.0', apiVersion: 2 });
    const owned: Dispose[] = [];
    await adapter.activate?.({ ...context, signal: controller.signal, extensions: extensions(id, generation, controller.signal),
      onDispose(release) { owned.push(release); return release; } });
    const dispose = async () => { controller.abort(); for (const release of owned.splice(0)) await release(); };
    releases.push(dispose);
    return dispose;
  };
  const stopAndroid = await activateAndroid(androidOwner, 1);
  assert.deepEqual(registry.catalog().views.map((view) => view.id), ['deviceforge_device_views.shared', DEVICE_SCREEN_VIEW.viewId],
    '投屏插件提供设备画面和独立直播，不登记旧应用');
  let appsContext: HostContext = {
    ...context,
    signal: appsOwner.signal,
    ui: access(DEVICE_APPS_VIEW.pluginId, 1, appsOwner),
    extensions: extensions(DEVICE_APPS_VIEW.pluginId, 1, appsOwner.signal),
  };
  const appsPlugin = createDeviceAppsPlugin({ id: DEVICE_APPS_VIEW.pluginId, version: '0.1.0', apiVersion: 2 });
  assert.ok(appsPlugin.activate);
  await appsPlugin.activate(appsContext);
  function access(pluginId: string, generation: number, controller: AbortController): UiAccess {
    return {
      ...registry.access({ pluginId, generation, signal: controller.signal }),
      async mount(id, element, caller) {
        caller.throwIfAborted();
        const resolved = registry.resolveView(id);
        if (!resolved) throw new Error('测试公开挂载目标暂不可用');
        const provider = resolved.instance.snapshot().provider?.pluginId;
        const source = provider === DEVICE_APPS_VIEW.pluginId ? appsContext : provider === DEVICES_PLUGIN_ID
          ? directoryContext ?? context : context;
        const mount = provider === DEVICE_APPS_VIEW.pluginId ? appsMount ?? resolved.definition.mount : resolved.definition.mount;
        return mount(element, { ...source, signal: AbortSignal.any([source.signal, caller]) }, resolved.instance);
      },
    };
  }
  const releasePublicUi = installPublicUi();
  const consumer = registry.access({ pluginId: 'test_shell', generation: 1, signal: owner.signal });
  const mounted = new Set<Dispose>();
  let sequence = 0;
  async function open(kind: 'screen' | 'apps', targetValue: JsonValue, visible = true) {
    const id = `test_shell.view.${++sequence}`;
    consumer.open({
      instanceId: id, workspaceId: 'test_shell.workspace',
      provider: kind === 'screen' ? DEVICE_SCREEN_VIEW : DEVICE_APPS_VIEW,
      target: targetValue, visible,
    });
    const resolved = registry.resolveView(id);
    assert.ok(resolved);
    const element = browser.window.document.createElement('div');
    browser.window.document.body.append(element);
    let dispose: Dispose = () => {};
    await act(async () => { dispose = await resolved.definition.mount(element,
      kind === 'screen' ? context : appsContext, resolved.instance); });
    mounted.add(dispose);
    return { id, element, dispose };
  }
  async function cleanup() {
    await act(async () => {
      for (const release of mounted) await release();
      androidOwner.abort();
      appsOwner.abort();
      owner.abort();
      for (const release of releases.reverse()) await release();
    });
    await services.dispose();
    await releasePublicUi();
    registry.dispose();
    points.dispose();
    await act(async () => { surfaces.dispose(); });
    browser.window.document.body.replaceChildren();
  }
  return { actions, pointOwner, androidOwner, stopAndroid, activateAndroid, services, requests, initialRequests: [...requests], registry, consumer, context, open, mounted, cleanup,
    async deviceContext(ui: UiAccess) {
      await releasePoint();
      services.runtime.webPlugins.register({ id: DEVICES_PLUGIN_ID, trusted: true, plugin: {
        id: DEVICES_PLUGIN_ID, version: '0.1.0', apiVersion: 2, panels: [],
        activate: async (origin) => {
          assert.ok(origin.extensions);
          directoryContext = { ...context, ui, extensions: { ...origin.extensions, points: extensions(DEVICES_PLUGIN_ID, 1, owner.signal).points } };
        },
      } });
      await services.runtime.webPlugins.load(DEVICES_PLUGIN_ID);
      assert.ok(directoryContext);
      return directoryContext;
    },
    stopApps() { appsOwner.abort(); },
    async reloadApps() {
      appsOwner.abort(); appsOwner = new AbortController();
      appsContext = { ...context, signal: appsOwner.signal, ui: access(DEVICE_APPS_VIEW.pluginId, 2, appsOwner),
        extensions: extensions(DEVICE_APPS_VIEW.pluginId, 2, appsOwner.signal) };
      const replacement = createDeviceAppsPlugin({ id: DEVICE_APPS_VIEW.pluginId, version: '0.1.0', apiVersion: 2 });
      assert.ok(replacement.activate); await replacement.activate(appsContext);
    },
  };
}

after(async () => {
  // 等待 React 已排队的根清理完成，再释放共用的浏览器全局对象。
  await act(async () => { await new Promise(resolve => setImmediate(resolve)); });
  loader.deregister();
  browser.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

test('投屏插件和独立应用插件各自提供真实视图，不重复挂载整个设备页', async () => {
  const f = await fixture();
  try {
    assert.deepEqual(f.registry.catalog().views.map((view) => view.id), ['deviceforge_device_views.shared', DEVICE_SCREEN_VIEW.viewId, DEVICE_APPS_VIEW.viewId]);
    const tasks = f.context.extensions?.points?.list({ id: 'deviceforge_devices.task-operations', version: '1' });
    assert.deepEqual(tasks?.find((entry) => entry.provider.pluginId === 'deviceforge_screen_android')?.data,
      { operations: ['runtime.status', 'record', 'open', 'open_webrtc'].map((action) => `plugin.mirroring.${action}`) });
    const screen = await f.open('screen', deviceTarget(first), false);
    const apps = await f.open('apps', deviceTarget(first));
    assert.ok(screen.element.querySelector('canvas[aria-label="设备实时投屏画面"]'));
    assert.equal(screen.element.querySelector('[data-product-section="apps"]'), null);
    assert.ok(apps.element.querySelector('[data-product-section="apps"]'));
    assert.equal(apps.element.querySelector('canvas'), null);
    assert.equal(apps.element.querySelector('[data-product-page="devices"]'), null);
    assert.deepEqual(f.requests, f.initialRequests);
  } finally { await f.cleanup(); }
});

test('严格匹配提供者与代次，不因localId相同而改选设备或执行目标业务', async () => {
  const f = await fixture();
  try {
    for (const reference of [second, { ...first, generation: 'wrong-generation' }]) {
      const screen = await f.open('screen', deviceTarget(reference));
      assert.match(screen.element.textContent ?? '', /设备目标已变化/);
      assert.equal(screen.element.querySelector('canvas'), null);
      assert.deepEqual(f.services.runtime.devices.snapshot().selection, first);
      await act(async () => { await screen.dispose(); });
    }
    const absent = await f.open('apps', deviceTarget(null));
    assert.match(absent.element.textContent ?? '', /请先在设备工作台选择设备/);
    assert.equal(absent.element.querySelector('[data-product-section="apps"]'), null);
    assert.deepEqual(f.requests, f.initialRequests);
  } finally { await f.cleanup(); }
});

test('应用视图隐藏与恢复保留同一实例及草稿，不提交任务或重新读取', async () => {
  const f = await fixture();
  try {
    const apps = await f.open('apps', deviceTarget(first));
    const input = apps.element.querySelector('input[aria-label="筛选应用标识"]');
    assert.ok(input instanceof browser.window.HTMLInputElement);
    const setter = Object.getOwnPropertyDescriptor(browser.window.HTMLInputElement.prototype, 'value')?.set;
    assert.ok(setter);
    await act(async () => {
      setter.call(input, 'my.unsaved.draft');
      input.dispatchEvent(new browser.window.Event('input', { bubbles: true }));
    });
    await act(async () => { f.consumer.setVisible(apps.id, false); });
    assert.equal(apps.element.querySelector('input[aria-label="筛选应用标识"]'), input);
    assert.ok(apps.element.querySelector('[data-active="false"][hidden][inert]'));
    assert.equal(input.value, 'my.unsaved.draft');
    await act(async () => { f.consumer.setVisible(apps.id, true); });
    assert.equal(apps.element.querySelector('input[aria-label="筛选应用标识"]'), input);
    assert.equal(input.value, 'my.unsaved.draft');
    assert.ok(apps.element.querySelector('[data-active="true"]'));
    assert.deepEqual(f.requests, f.initialRequests);
  } finally { await f.cleanup(); }
});

test('公共画面来源通过设备接口调用按键，同名设备切换后拒绝旧会话', async () => {
  const f = await fixture(undefined, true);
  const owner = new AbortController();
  try {
    const entries = f.context.extensions?.points?.list(DEVICE_SCREEN_SOURCES);
    const entry = entries?.find(item => item.state === 'active');
    assert.deepEqual(entry?.data, deviceTarget(first));
    const source = entry?.payload as SessionScreenSource;
    assert.equal(source.kind, 'media-session');
    const media = source.connect(owner.signal);
    try {
      assert.equal(media.hasInput(), true);
      // 请求已由 SDK 路由到 HTTP 边界，模拟服务在执行前拒绝，避免触碰真实设备。
      await assert.rejects(media.press(media.keyCodes['主屏'], signal()));
      assert.deepEqual(f.actions, [{ provider_id: first.providerId, generation: first.generation,
        device_id: first.localId, capability: 'input', version: 1, input: { action: { kind: 'keyevent', key_code: 3 } } }]);
      f.services.runtime.devices.select(second);
      assert.equal(source.signal.aborted, true);
      assert.equal(media.hasInput(), false);
      await assert.rejects(media.press(media.keyCodes['主屏'], signal()));
      assert.throws(() => source.connect(owner.signal));
      assert.equal(f.actions.length, 1);
    } finally { await media.dispose(); }
  } finally { owner.abort(); await f.cleanup(); }
});

test('画面适配器独立停用后不可用，再启用恢复，不回退到隐式来源', async () => {
  const f = await fixture();
  try {
    const screen = await f.open('screen', deviceTarget(first));
    assert.ok(screen.element.querySelector('canvas'));
    await act(async () => { await f.stopAndroid(); });
    assert.equal(screen.element.querySelector('canvas'), null);
    assert.match(screen.element.textContent ?? '', /暂无可用画面来源/);
    await act(async () => { await f.activateAndroid(new AbortController(), 2); });
    assert.ok(screen.element.querySelector('canvas'));
  } finally { await f.cleanup(); }
});

test('实例换代即时释放旧挂载，旧释放句柄不会拆除新代视图', async () => {
  const f = await fixture();
  try {
    const original = await f.open('screen', deviceTarget(first), false);
    await act(async () => { f.services.runtime.devices.select(second); });
    assert.match(original.element.textContent ?? '', /设备目标已变化/);
    await act(async () => { f.consumer.setTarget(original.id, deviceTarget(second)); });
    assert.equal(original.element.childNodes.length, 0);
    const current = f.registry.resolveView(original.id);
    assert.ok(current);
    let release: Dispose = () => {};
    await act(async () => { release = await current.definition.mount(original.element, f.context, current.instance); });
    f.mounted.add(release);
    assert.ok(original.element.querySelector('canvas'));
    await act(async () => { await original.dispose(); });
    assert.ok(original.element.querySelector('canvas'));
    assert.equal(original.element.getAttribute('data-device-generation'), null);
    assert.equal(original.element.querySelector('[data-device-generation]')?.getAttribute('data-device-generation'),
      String(current.instance.snapshot().generation));
    assert.deepEqual(f.requests, f.initialRequests);
  } finally { await f.cleanup(); }
});

test('剩余画面单实例资源拒绝重复挂载，原视图不受影响且释放后可重新挂载', async () => {
  const f = await fixture();
  try {
    const screen = await f.open('screen', deviceTarget(first), false);
    await assert.rejects(f.open('screen', deviceTarget(first), false), /设备画面已打开/);
    assert.ok(screen.element.querySelector('canvas'));
    await act(async () => { await screen.dispose(); });
    const next = await f.open('screen', deviceTarget(first), false);
    assert.ok(next.element.querySelector('canvas'));
    assert.deepEqual(f.requests, f.initialRequests);
  } finally { await f.cleanup(); }
});

test('投屏公开开关默认兼容，关闭应用入口时即使pane为apps也只显示参数', async () => {
  const f = await fixture();
  const element = browser.window.document.createElement('div');
  browser.window.document.body.append(element);
  const root = createRoot(element);
  try {
    await act(async () => { root.render(createElement(DeviceScreen, { services: f.services, active: false, pane: 'apps' })); });
    assert.equal(element.querySelector('.device-workbench')?.getAttribute('data-pane'), 'apps');
    assert.ok([...element.querySelectorAll('[role="tab"]')].some((tab) => tab.textContent === '应用'));
    await act(async () => { root.render(createElement(DeviceScreen, {
      services: f.services, active: false, pane: 'apps', applicationPane: false,
    })); });
    assert.equal(element.querySelector('.device-workbench')?.getAttribute('data-pane'), 'params');
    assert.equal([...element.querySelectorAll('[role="tab"]')].some((tab) => tab.textContent === '应用'), false);
    assert.equal(element.querySelector('[data-product-section="apps"]'), null);
    assert.deepEqual(f.requests, f.initialRequests);
  } finally {
    await act(async () => { root.unmount(); });
    await f.cleanup();
  }
});

test('热更新先撤销普通请求，协商中的投屏只用清理通道释放一次', async () => {
  const f = await fixture();
  try {
    const { createAndroidMedia } = await import('../plugins/screen-android/src/media.ts');
    const owner = new AbortController();
    const operation = 'plugin.mirroring.open_webrtc';
    const session = { id: '12345678-1234-1234-1234-123456789abc', operation, plugin_id: 'mirroring',
      generation: 'g1', created_at: 1, status: 'running', output_sequence: 0 };
    const cleanupPaths: string[] = [], ordinary: string[] = [];
    const { transport } = f.context;
    assert.ok(transport);
    const screen = createAndroidMedia({ ...f.context, signal: owner.signal,
      transport: { ...transport, async request({ path }, signal) {
        ordinary.push(path);
        if (path === '/api/v2/session-definitions') return { logId: null, data: { revision: 1, sessions: [{
          id: operation, title: '投屏', input_schema: { type: 'object' },
          execution: { api_version: 1, source: 'declared', total_timeout_ms: 3600000 },
        }] } };
        if (path === '/api/v2/sessions') return { logId: null, data: session };
        if (path.includes('/output?')) return new Promise<never>((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
        throw new Error('撤销后不得复用普通通道');
      } },
      onCleanup(callback) {
        return () => callback({ signal: signal(), deadline: Date.now() + 5000,
          transport: { async request({ path }) {
            cleanupPaths.push(path);
            return { logId: null, data: { ...session, status: 'finished', completion: { process_exited: true, cleanup: 'complete' } } };
          } },
        });
      },
    }, owner.signal, first);
    await assert.rejects(screen.mirroring.record({ device_id: 'wrong', duration_ms: 1000 }, owner.signal), /设备已变化/);
    const mirror = screen.webRtcMirroring;
    await mirror.refreshDefinitions(owner.signal);
    const opening = assert.rejects(mirror.open({ device_id: first.localId }, owner.signal));
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(mirror.snapshot().session?.id, session.id);
    owner.abort();
    await opening;
    await screen.dispose();
    assert.equal(ordinary.some(path => path.endsWith('/release')), false);
    assert.deepEqual(cleanupPaths, ['/api/v2/sessions/' + session.id + '/release']);
    assert.equal(mirror.snapshot().session, null);
  } finally { await f.cleanup(); }
});

test('画面可见性沿原active入口暂停读取，隐藏保留组件且不派发会话写入', async () => {
  const f = await fixture();
  try {
    const screen = await f.open('screen', deviceTarget(first), false);
    const canvas = screen.element.querySelector('canvas');
    assert.ok(canvas);
    assert.deepEqual(f.requests, f.initialRequests);
    await act(async () => { f.consumer.setVisible(screen.id, true); });
    const reads = f.requests.slice(f.initialRequests.length);
    assert.ok(reads.length > 0);
    assert.ok(reads.every((request) => request.method === 'GET' &&
      ['/api/v2/session-definitions', '/api/v2/plugins/mirroring/recovery', '/api/v2/plugin-installations'].includes(request.path)));
    const count = f.requests.length;
    await act(async () => { f.consumer.setVisible(screen.id, false); });
    assert.equal(screen.element.querySelector('canvas'), canvas);
    assert.ok(screen.element.querySelector('[data-device-view="screen"][hidden]'));
    assert.equal(f.requests.length, count);
  } finally { await f.cleanup(); }
});

const mirroring: PluginInstallation = {
  id: 'mirroring', name: '投屏', version: '1.0.0', revision: 'release-1', enabled: true, status: 'enabled',
  components: [], description: '', summary: '',
};

test('设备插件已启用但缺少依赖时不提示重新启用，也不误报未安装', () => {
  assert.deepEqual(installationIssue({ ...mirroring, status: 'dependencies_required' }, '投屏插件'), {
    reason: '投屏插件依赖未就绪', title: '查看依赖', href: '#/marketplace?dependencies=mirroring', dependencyId: 'mirroring',
  });
  assert.deepEqual(installationIssue({ ...mirroring, id: 'android-packages', status: 'configuration_required' }, '设备应用插件'), {
    reason: '设备应用插件需要配置', title: '去配置', href: '#/marketplace?configure=android-packages',
  });
  assert.deepEqual(installationIssue({ ...mirroring, enabled: false, status: 'installed' }, '投屏插件'), {
    reason: '投屏插件已停用', title: '管理插件', href: '#/marketplace?manage=mirroring',
  });
  assert.equal(installationIssue({ ...mirroring, status: 'recovery_blocked' }, '投屏插件')?.href, '#/marketplace?manage=mirroring');
  assert.equal(installationIssue({ ...mirroring, status: 'recovery_blocked', failure: { phase: 'component_cleanup', reason: '上次回收未确认' } }, '投屏插件'), null);
  assert.equal(installationIssue(mirroring, '投屏插件'), null);
  assert.equal(installationIssue(undefined, '投屏插件'), null);
});

test('工作台仅在投屏参数可见且依赖未就绪时读取版本，隐藏后取消读取', async unit => {
  const workspace = await fixture();
  const element = browser.window.document.createElement('div');
  const root = createRoot(element);
  const { services } = workspace;
  const snapshot = services.runtime.devices.snapshot();
  const devices = { ...services.runtime.devices, subscribe: () => () => {}, snapshot: () => ({
    ...snapshot, providers: snapshot.providers.map(provider => ({ ...provider, definition: { ...provider.definition,
      capabilities: provider.definition.capabilities.map(item => ({ ...item, operation: 'plugin.android-device.read' })),
    } })),
  }) };
  const reads: AbortSignal[] = [];
  unit.mock.method(services.client, 'call', async (_endpoint: unknown, target: unknown, request: AbortSignal) => {
    assert.deepEqual(target, { kind: 'release', id: 'mirroring' });
    reads.push(request);
    return new Promise<never>(() => {});
  });
  async function render(status: PluginInstallation['status'], active: boolean, pane: 'params' | 'apps' = 'params') {
    const source = services.runtime.pluginInstallations;
    const pluginInstallations = { ...source, subscribe: () => () => {}, snapshot: () => ({
      ...source.snapshot(), result: { logId: 'test', data: [{ ...mirroring, status }] },
    }) };
    const runtime = { ...services.runtime, devices, pluginInstallations };
    await act(async () => root.render(createElement(DeviceScreen, { services: { ...services, runtime }, active, pane,
      applicationContent: '应用', studio: { actionTarget: null, panelOpen: true, setPanelOpen() {} },
    })));
  }
  try {
    await render('dependencies_required', false);
    await render('dependencies_required', true, 'apps');
    await render('configuration_required', true);
    assert.ok(element.querySelector('a[href="#/marketplace?configure=mirroring"]'));
    assert.equal(reads.length, 0);
    await render('dependencies_required', true);
    assert.ok(element.querySelector('a[href="#/marketplace?dependencies=mirroring"]'));
    assert.equal(reads.length, 1);
    assert.equal(reads[0]?.aborted, false);
    await render('dependencies_required', false);
    assert.equal(reads[0]?.aborted, true);
  } finally {
    await act(async () => root.unmount());
    await workspace.cleanup();
  }
});

test('包名插件只改应用抽屉文字，按项目和渠道检索且启动保留原包名', async () => {
  const { AppLauncher, launcherActions } = await import('../plugins/device-views/src/pages/devices/screen/AppLauncher.tsx');
  const { capabilityGate } = await import('@deviceforge/business-kit/device');
  const workspace = await fixture();
  const element = document.body.appendChild(document.createElement('div'));
  const root = createRoot(element);
  const { context } = workspace;
  const operation = 'plugin.apktool_package_names.resolve';
  const identifiers = ['org.demo.photos', 'org.demo.music'];
  let packageReads = 0;
  const caps = ['packages', 'app.start'].map(id => ({ id, version: 1, scope: 'device',
    operation: 'plugin.android-device.' + id, access: id === 'packages' ? 'read' : 'write' }));
  const initial = context.devices!.snapshot();
  const snapshot = { ...initial,
    providers: initial.providers.map(p => ({ ...p, definition: { ...p.definition, capabilities: caps } })),
    selected: { ...initial.selected, capabilities: caps.map(({ id }) => ({ id, version: 1, available: true })) },
  } as unknown as typeof initial;
  const data = [...caps.map(cap => ({ id: cap.operation, input_schema: { properties: { input: {
    type: 'object', required: cap.id === 'packages' ? [] : ['package'],
    properties: cap.id === 'packages' ? { launcher: { type: 'boolean' } } : { package: { type: 'string' } },
  } } } })), { id: operation }] as unknown as import('@deviceforge/plugin-sdk').Operation[];
  const catalog = { pending: false, result: { data, logId: null }, error: null };
  const calls: unknown[] = [];
  const reply = (operation: string, result: unknown) => ({ logId: null, data: {
    id: 'job', operation, status: 'succeeded', result: { result, artifacts: [] },
  } });
  const services = {
    context: { ...context, submit: async (op: string, input: unknown) => {
      calls.push([op, input]);
      // 独立插件任务与设备能力的结果结构不同，匹配线上 /jobs/{id} 响应。
      return { logId: null, data: { id: 'resolve-job', operation: op, status: 'succeeded',
        result: { matches: [{ identifier: identifiers[0], project: '示例项目', channel: '官网' }] },
      } };
    } },
    operations: { snapshot: () => catalog, subscribe: () => () => {} },
    devices: { snapshot: () => snapshot, subscribe: () => () => {},
      invoke: async ({ capability, input }: { capability: string; input: unknown }) => {
        if (capability === 'packages') packageReads++;
        else calls.push([capability, input]);
        return reply('plugin.android-device.' + capability, capability === 'packages' ? {
          output: identifiers.join('\n'), applications: [
            { identifier: identifiers[0], label: '相册', icon: 'AAAA' }, { identifier: identifiers[1], label: '音乐' },
          ],
        } : {});
      } },
  } as unknown as import('../plugins/device-views/src/services.ts').LauncherServices;
  const { LauncherNameContext, registerLauncherName } = await import('../plugins/device-views/src/application-name.ts');
  let control!: import('@deviceforge/plugin-sdk').ControlRegistration;
  let bound: HTMLElement | undefined;
  let shows = 0;
  const anchor = registerLauncherName({ ...context, navigation: {
    registerControl(input) { control = input; return { locationId: 'opaque', dispose() {} }; },
    bindControl(node, id) {
      assert.equal(id, 'application.name');
      bound = node;
      return () => { if (bound === node) bound = undefined; };
    },
  } as import('@deviceforge/plugin-sdk').NavigationAccess });
  const render = (open = true) => act(async () => root.render(createElement(LauncherNameContext.Provider, { value: anchor }, createElement(AppLauncher, {
    services, target: snapshot.selection, open, catalogPending: false, trigger: { current: null },
    screen: null, frame: null, progressTarget: null, landscape: false, actions: launcherActions(snapshot, data),
    listing: capabilityGate(snapshot, data, 'packages'), recents: capabilityGate(snapshot, data, 'app.recents'),
    refreshCatalog() {}, close() {}, show() { shows++; }, sampleOnLaunch: undefined,
  }))));
  try {
    assert.equal(control.id, 'application.name');
    assert.equal(control.publicAnchor, true);
    assert.deepEqual(control.keywords, ['应用抽屉']);
    assert.equal(control.sources?.[0]?.kind, 'operation');
    assert.equal(control.sources?.[0]?.id, operation);
    assert.equal(control.availability?.().available, true);
    await control.present?.(new AbortController().signal);
    await render(false);
    assert.equal(control.availability?.().reason, 'no_data');
    assert.equal(shows, 0);
    assert.equal(packageReads, 0);
    assert.deepEqual(calls, []);
    await render();
    assert.deepEqual(calls, [[operation, { identifiers }]]);
    const tile = () => element.querySelector<HTMLButtonElement>('button[aria-label^="启动 "]:has(img)')!;
    assert.equal(tile().getAttribute('title'), null);
    assert.equal(tile().textContent, '示例项目 · 官网');
    assert.equal(tile().querySelector('img')?.getAttribute('src'), 'data:image/webp;base64,AAAA');
    const tabs = () => element.querySelector('[aria-label="按项目筛选"]')!;
    const settings = () => element.querySelector<HTMLButtonElement>('[aria-label="应用设置"]')!;
    const back = () => element.querySelector<HTMLButtonElement>('[aria-label="返回应用列表"]')!;
    const checkbox = () => element.querySelector<HTMLInputElement>('[aria-label="显示项目页签"] input')!;
    await act(async () => tabs().querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!.click());
    await act(async () => settings().click());
    assert.equal(element.querySelectorAll('[role="dialog"]').length, 1);
    assert.equal(element.querySelector('[aria-label="搜索应用"]'), null);
    assert.equal(element.querySelector('[aria-label="应用列表"]'), null);
    assert.equal(element.querySelector('[aria-label="启动应用时自动采样"]'), null);
    assert.ok(document.activeElement === back());
    assert.equal(checkbox().checked, true);
    await act(async () => checkbox().click());
    assert.ok(back(), '隐藏最后一个项目后仍在设置页');
    await act(async () => back().click());
    assert.equal(tabs(), null, '只剩全部时不占用页签行');
    assert.ok(document.activeElement === settings());
    assert.equal(tile().textContent, '示例项目 · 官网');
    assert.ok(element.querySelector('[aria-label="启动 音乐"]'));
    await render(false);
    await act(async () => { await control.present?.(new AbortController().signal); });
    assert.equal(shows, 1);
    await render();
    assert.equal(packageReads, 1);
    assert.equal(tabs(), null);
    assert.ok(settings(), '重新打开时保留设置入口');
    await act(async () => settings().click());
    assert.equal(checkbox().checked, false);
    await act(async () => checkbox().click());
    await act(async () => {
      checkbox().dispatchEvent(new browser.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    assert.equal(tabs().textContent, '全部示例项目');
    assert.equal(tabs().querySelector('[aria-pressed="true"]')?.textContent, '全部');
    assert.ok(document.activeElement === settings());
    const search = element.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(browser.window.HTMLInputElement.prototype, 'value')!.set!.call(search, '官网');
      search.dispatchEvent(new browser.window.Event('input', { bubbles: true }));
    });
    assert.equal(element.querySelector('[aria-label="启动 音乐"]'), null);
    await act(async () => element.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!.click());
    assert.equal(tile().textContent, '官网');
    element.querySelector<HTMLElement>('[aria-label="应用列表"]')!.scrollTop = 120;
    await act(async () => settings().click());
    await act(async () => back().click());
    assert.equal(element.querySelector<HTMLInputElement>('input[type="search"]')?.value, '官网');
    assert.equal(element.querySelector<HTMLElement>('[aria-label="应用列表"]')?.scrollTop, 120);
    assert.equal(tile().textContent, '官网');
    await act(async () => settings().click());
    await act(async () => { await control.present?.(new AbortController().signal); });
    assert.equal(shows, 1);
    assert.equal(bound?.textContent, '示例项目 · 官网');
    assert.equal(bound?.tagName, 'SPAN');
    assert.equal(packageReads, 1);
    assert.equal(tabs().querySelector('[aria-pressed="true"]')?.textContent, '全部');
    assert.equal(element.querySelector<HTMLInputElement>('input[type="search"]')?.value, '');
    assert.deepEqual(calls, [[operation, { identifiers }]]);
    await act(async () => tile().click());
    assert.deepEqual(calls[1], ['app.start', { package: 'org.demo.photos' }]);
    data.pop();
    await render();
    assert.equal(element.querySelector('[aria-label="按项目筛选"]'), null);
    assert.equal(settings(), null);
    assert.equal(control.availability?.().reason, 'no_data');
    assert.equal(bound, undefined);
  } finally {
    browser.window.localStorage.removeItem('deviceforge.studio.launcher.hiddenProjects');
    await act(async () => root.unmount());
    await workspace.cleanup();
  }
});

test('应用抽屉缓存、搜索、悬浮工具、危险操作确认、日志下载和底栏手机控制', async (unit) => {
  const workspace = await fixture();
  const { services } = workspace;
  const element = browser.window.document.createElement('div');
  browser.window.document.body.append(element);
  const root = createRoot(element);
  const calls: unknown[] = [];
  const capabilities = ['packages', 'app.start', 'app.stop', 'app.reset', 'app.uninstall', 'app.install', 'app.install_apks', 'logcat', 'wifi', 'input', 'screenshot'].map((id) => ({
    id, operation: `plugin.android-device.${id}`, scope: 'device', version: 1,
    access: id === 'packages' || id === 'logcat' ? 'read' : 'write',
  }));
  const snapshot = services.runtime.devices.snapshot();
  const directory = {
    ...snapshot,
    providers: snapshot.providers.map(provider => ({ ...provider, definition: { ...provider.definition, capabilities } })),
    selected: { ...snapshot.selected, capabilities: capabilities.map(({ id }) => ({ id, version: 1, available: true })) },
  };
  const catalog = capabilities.map(({ id, operation }) => ({
    id: operation, title: id, input_schema: { properties: { input: {
      type: 'object', required: id.startsWith('app.install') ? ['artifact_id'] : id.startsWith('app.') ? ['package'] : id === 'wifi' ? ['enabled'] : [],
      properties: id === 'packages' ? { launcher: { type: 'boolean' } }
        : id.startsWith('app.install') ? { artifact_id: { type: 'string' } }
        : id === 'wifi' ? { enabled: { type: 'boolean' } } : id === 'logcat' ? {} : { package: { type: 'string' } },
    } } },
  }));
  const initialList = deferred<void>();
  const backgroundList = deferred<void>();
  let packageReads = 0;
  let foreground = 'org.demo.music';
  let rejectStop = false;
  const devices = { ...services.runtime.devices, snapshot: () => directory,
    invoke: async ({ capability, input }: { capability: string; input: unknown }) => {
      calls.push([capability, input]);
      if (capability === 'app.stop' && rejectStop) throw new Error('模拟设备拒绝停止应用');
      if (capability === 'packages') {
        packageReads++;
        if (packageReads === 1) await initialList.promise;
        if (packageReads === 2) await backgroundList.promise;
      }
      const result = capability === 'app.recents' ? {
        output: 'org.demo.music\norg.demo.notes\norg.demo.chat\norg.demo.mail\norg.demo.maps\norg.demo.books', foreground,
        revision: 'a'.repeat(64),
        applications: [
          { identifier: 'org.demo.notes', label: '笔记', preview: 'AAAA' },
          { identifier: 'org.demo.chat', label: '聊天' },
          { identifier: 'org.demo.mail', label: '邮件' },
          { identifier: 'org.demo.maps', label: '地图' },
          { identifier: 'org.demo.books', label: '阅读' },
        ],
      } : capability === 'packages' ? {
        output: 'package:org.demo.photos\npackage:org.demo.music',
        applications: [
          { identifier: 'org.demo.photos', label: '相册', icon: 'AAAA' },
          { identifier: 'org.demo.music', label: '音乐' },
        ],
      } : {};
      const artifacts = capability === 'logcat' || capability === 'screenshot' ? [{
        id: `${capability}-${calls.length}`, filename: capability === 'logcat' ? 'logcat.txt' : 'image.png',
        media_type: capability === 'logcat' ? 'text/plain' : 'image/png', size: 3, created_at: 1,
        sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      }] : [];
      return { logId: 'test', data: { id: 'job', operation: `plugin.android-device.${capability}`,
        status: 'succeeded', result: { result, artifacts } } };
    },
  };
  const state = createOperationState();
  let catalogReads = 0;
  const operations = { ...services.runtime.operations, ...state,
    refresh: (signal: AbortSignal) => state.refresh(async () => {
      catalogReads++;
      if (catalogReads === 2) throw new Error('目录暂时不可用');
      return { data: [...catalog, { id: 'plugin.mirroring.record' }] as unknown as OperationDto[], logId: 'test' };
    }, signal),
  };
  const recorder = {
    ...services.mirroring,
    async refreshOperations() {},
    async record(input: { device_id: string; duration_ms: number }) {
      calls.push(['record', input.device_id, input.duration_ms]);
      return { data: {} };
    },
    async downloadRecording() { return { data: new Blob(['movie'], { type: 'video/mp4' }) }; },
  };
  const artifacts = { download: async (id: string) => {
    assert.match(id, /^(logcat|screenshot)-\d+$/);
    return { data: new Blob(['abc']), logId: 'test' };
  } };
  const uploadId = '11111111-1111-4111-8111-111111111111';
  const builtId = '22222222-2222-4222-8222-222222222222';
  const subject = { ...services, mirroring: recorder, runtime: { ...services.runtime, devices, operations, artifacts },
    artifactBrowser: { upload: async () => ({ data: { id: uploadId } }) },
    packageAnalysis: { buildApks: async (input: unknown) => {
      assert.deepEqual(input, { artifact_id: uploadId, mode: 'default' });
      return { data: { artifacts: [{ filename: 'built.apks', id: builtId }] } };
    } },
  } as unknown as typeof services;
  const downloads: string[] = [];
  const anchor = browser.window.HTMLAnchorElement.prototype;
  const click = anchor.click;
  const button = (label: string) => {
    const item = element.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    assert.ok(item, label);
    return item;
  };
  try {
    anchor.click = function () { downloads.push(this.download); };
    const sampled: unknown[] = [];
    const studio = { actionTarget: null, panelOpen: false, setPanelOpen() { assert.fail('截图不应打开参数面板'); },
      sampleOnLaunch: async (name: string, _signal: AbortSignal, settings: unknown) => sampled.push([name, settings]) };
    await act(async () => root.render(createElement(DeviceScreen, { services: subject, active: true, studio })));
    assert.equal(calls.length, 0);
    assert.equal(catalogReads, 1);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 450)); });
    assert.equal(packageReads, 1, '选机稳定后应在第一次展开前预读应用列表');
    await act(async () => button('打开设备应用').click());
    assert.equal(catalogReads, 1);
    await act(async () => button('关闭应用列表').click());
    await act(async () => button('打开设备应用').click());
    assert.equal(packageReads, 1, '快速关闭再打开复用正在进行的读取');
    await act(async () => { initialList.resolve(); });
    await act(async () => button('关闭应用列表').click());
    await act(async () => button('打开设备应用').click());
    assert.equal(packageReads, 1, '再次打开直接使用已加载的图标');
    for (const active of [false, true]) {
      await act(async () => root.render(createElement(DeviceScreen, { services: subject, active, studio })));
    }
    await act(async () => button('打开设备应用').click());
    assert.equal(packageReads, 1, '切页后仍复用当前设备应用列表');
    assert.equal(button('启动 相册').querySelector('img')?.getAttribute('src'), 'data:image/webp;base64,AAAA');
    const filter = async (value: string) => act(async () => {
      const search = element.querySelector<HTMLInputElement>('input[aria-label="搜索应用"]');
      assert.ok(search);
      Object.getOwnPropertyDescriptor(browser.window.HTMLInputElement.prototype, 'value')!.set!.call(search, value);
      search.dispatchEvent(new browser.window.Event('input', { bubbles: true }));
    });
    await filter('相册');
    assert.equal(element.querySelector('[aria-label="启动 音乐"]'), null);
    const panel = element.querySelector<HTMLElement>('[aria-label="设备应用"]')!;
    const tile = button('启动 相册').closest('li')!;
    panel.getBoundingClientRect = () => new browser.window.DOMRect(0, 0, 300, 320);
    tile.getBoundingClientRect = () => new browser.window.DOMRect(192, 206, 94, 98);
    await act(async () => {
      button('启动 相册').dispatchEvent(new browser.window.MouseEvent('mouseover', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 260));
    });
    const toolbar = element.querySelector<HTMLElement>('[aria-label="相册 操作"]')!;
    assert.equal(button('启动 相册').getAttribute('title'), null);
    assert.ok(toolbar.textContent!.includes('相册 · org.demo.photos'));
    assert.equal(toolbar.style.left, '8px');
    assert.equal(toolbar.style.top, '206px');
    assert.ok(toolbar.classList.contains('-translate-y-full'));
    const focusApp = async () => act(async () => {
      button('启动 相册').blur();
      button('启动 相册').focus();
    });
    const confirm = async (text: string) => act(async () => {
      const choice = Array.from(element.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button'))
        .find((item) => item.textContent === text);
      assert.ok(choice, text);
      choice.click();
    });
    await act(async () => button('停止').click());
    await focusApp();
    await act(async () => {
      button('缓存日志').click();
      await new Promise(requestAnimationFrame);
    });
    assert.match(downloads[0]!, /^\d{8}-\d{6}_相册\.txt$/);
    await focusApp();
    await act(async () => button('卸载').click());
    await confirm('取消');
    assert.equal(calls.length, 3);
    await focusApp();
    await act(async () => button('重置数据').click());
    assert.equal(calls.length, 3);
    await confirm('确认重置');
    await focusApp();
    await act(async () => button('卸载').click());
    await confirm('确认卸载');
    assert.equal(element.querySelector('[aria-label="启动 相册"]'), null);
    await filter('MUSIC');
    assert.equal(element.querySelector('[aria-label="启动 相册"]'), null);
    assert.equal(element.querySelector('[aria-label="启动应用时自动采样"]'), null);
    await act(async () => button('应用设置').click());
    assert.equal(element.querySelector('[aria-label="搜索应用"]'), null);
    const toggle = button('启动应用时自动采样');
    assert.equal(toggle.getAttribute('aria-checked'), 'false');
    const settings = Array.from(element.querySelectorAll<HTMLSelectElement>('[aria-label="设备应用"] select'));
    const interval = settings.find(field => field.closest('label')?.textContent?.includes('采样间隔'));
    const duration = settings.find(field => field.closest('label')?.textContent?.includes('最长时长'));
    assert.equal(interval?.value, '1');
    assert.equal(duration?.value, '30');
    assert.ok(duration);
    await act(async () => {
      duration.value = '5';
      duration.dispatchEvent(new browser.window.Event('change', { bubbles: true }));
    });
    await act(async () => toggle.click());
    await act(async () => button('返回应用列表').click());
    assert.equal(element.querySelector<HTMLInputElement>('input[type="search"]')?.value, 'MUSIC');
    await act(async () => button('启动 音乐').click());
    assert.deepEqual(sampled, [['org.demo.music', { interval_ms: 1000, duration_secs: 300 }]]);
    assert.equal(button('打开设备应用').getAttribute('aria-expanded'), 'false');
    await act(async () => button('主屏').click());
    await act(async () => button('锁屏').click());
    await act(async () => button('录屏').click());
    assert.equal(downloads[1], 'screen.mp4');
    assert.equal(button('Wi-Fi 控制').disabled, false);
    await act(async () => {
      button('Wi-Fi 控制').dispatchEvent(new browser.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    const enable = Array.from(browser.window.document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
      .find((item) => item.textContent === '开启 Wi-Fi');
    assert.ok(enable);
    await act(async () => enable.click());
    assert.deepEqual(calls, [
      ['packages', { launcher: true }],
      ['app.stop', { package: 'org.demo.photos' }],
      ['logcat', {}],
      ['app.reset', { package: 'org.demo.photos' }],
      ['app.uninstall', { package: 'org.demo.photos' }],
      ['app.start', { package: 'org.demo.music' }],
      ['input', { action: { kind: 'keyevent', key_code: 3 } }],
      ['input', { action: { kind: 'keyevent', key_code: 223 } }],
      ['record', first.localId, 10000],
      ['wifi', { enabled: true }],
    ]);
    await act(async () => button('打开设备应用').click());
    assert.equal(element.querySelector('[aria-label="启动 相册"]'), null, '已卸载应用不应从缓存恢复');
    await act(async () => state.invalidate());
    assert.equal(catalogReads, 2);
    const retry = [...element.querySelectorAll('button')].find((item) => item.textContent === '刷新能力目录');
    assert.ok(retry);
    await act(async () => retry.click());
    assert.equal(catalogReads, 3);
    assert.ok(button('启动 音乐'));
    assert.equal(packageReads, 1, '目录恢复后仍复用同一设备的列表');
    await act(async () => button('关闭应用列表').click());
    const now = Date.now();
    unit.mock.method(Date, 'now', () => now + 6 * 60_000);
    await act(async () => button('打开设备应用').click());
    assert.equal(packageReads, 2);
    assert.equal(button('启动 音乐').getAttribute('aria-disabled'), 'false', '后台刷新时仍可直接启动');
    await act(async () => { backgroundList.reject(new Error('暂时不可用')); });
    assert.ok(button('启动 音乐'));
    assert.match(element.textContent!, /刷新失败/);
    await act(async () => button('刷新应用').click());
    assert.equal(packageReads, 3);
    assert.ok(button('启动 相册'));
    await act(async () => button('应用设置').click());
    assert.equal(button('启动应用时自动采样').getAttribute('aria-checked'), 'true');
    await act(async () => button('启动应用时自动采样').click());
    for (const suffix of ['apk', 'APKS', 'aab']) {
      await act(async () => button('关闭应用列表').click());
      const drag = (type: string, node: Element) => {
        const event = new browser.window.Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'dataTransfer', { value: {
          types: ['Files'], files: [new File(['test'], `demo.${suffix}`)],
        } });
        node.dispatchEvent(event);
      };
      await act(async () => drag('dragover', button('打开设备应用')));
      assert.match(element.textContent!, /拖动到此处进行安装/);
      const before: number = calls.length;
      await act(async () => drag('drop', element.querySelector('[aria-label="设备应用"]')!));
      assert.deepEqual(calls.slice(before), [
        [suffix === 'apk' ? 'app.install' : 'app.install_apks', { artifact_id: suffix === 'aab' ? builtId : uploadId }],
        ['packages', { launcher: true }],
      ]);
      assert.doesNotMatch(element.textContent!, /安装完成|正在上传|正在安装到设备/);
      assert.equal(element.querySelector('[aria-label="安装进度"], [aria-label$=" 更多操作"]'), null);
    }
    await act(async () => button('关闭应用列表').click());
    const dragOver = (node: Element, data: object) => {
      const event = new browser.window.Event('dragover', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], files: [], ...data } });
      node.dispatchEvent(event);
    };
    const launcher = button('打开设备应用');
    const unknown = { items: [{ kind: 'file', type: '' }] };
    await act(async () => {
      dragOver(launcher, { files: [new File(['test'], 'demo.txt')] });
      dragOver(launcher, { items: [{ kind: 'file', type: 'image/png' }] });
      dragOver(element.querySelector('.media-canvas-area')!, unknown);
      launcher.dispatchEvent(new browser.window.Event('dragstart', { bubbles: true }));
      dragOver(launcher, unknown);
      launcher.dispatchEvent(new browser.window.Event('dragend', { bubbles: true }));
    });
    assert.equal(element.querySelector('[aria-label="设备应用"]'), null);
    await act(async () => dragOver(launcher, unknown));
    assert.match(element.textContent!, /拖动到此处进行安装/);
    await act(async () => button('关闭应用列表').click());
    const capture = [...element.querySelectorAll('button')].find((item) => item.textContent === '截图');
    assert.ok(capture);
    const shoot = () => act(async () => {
      capture.click();
      await new Promise(requestAnimationFrame);
    });
    await shoot();
    assert.ok(button('查看最近 1 张截图'));
    await shoot();
    assert.equal(button('查看最近 2 张截图').querySelectorAll('img').length, 2);
    const recent = { id: 'app.recents', operation: 'plugin.android-device.app.recents', scope: 'device', version: 1, access: 'read' };
    capabilities.push(recent);
    directory.selected.capabilities.push({ id: recent.id, version: 1, available: true });
    const recentOperation = { id: recent.operation, title: recent.id, input_schema: { properties: {
      input: { type: 'object', required: [], properties: { known: { type: 'string' } } },
    } } };
    await act(async () => {
      await state.refresh(async () => ({ data: [...catalog, recentOperation] as unknown as OperationDto[], logId: 'test' }), signal());
    });
    assert.deepEqual(calls.at(-1), ['app.recents', {}]);
    const notes = button('切换到 笔记');
    assert.ok(notes.closest('.media-canvas-area'), '未投屏也能看到最近任务');
    assert.equal(notes.closest('.media-frame'), null, '任务栏独立于设备画面');
    assert.equal(notes.querySelector('img')?.src, 'data:image/webp;base64,AAAA');
    assert.equal(button('切换到 聊天').querySelector('img'), null);
    assert.equal(element.querySelector('[aria-label="切换到 音乐"]'), null);
    const area = element.querySelector<HTMLElement>('.media-canvas-area')!;
    const rail = area.querySelector<HTMLElement>('.studio-recents')!;
    async function swipe(item: HTMLButtonElement, x: number, y: number, cancel = false) {
      const pointer = (type: string, clientX: number, clientY: number) => item.dispatchEvent(
        new browser.window.PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 3, clientX, clientY }));
      await act(async () => {
        pointer('pointerdown', 120, 120);
        pointer('pointermove', 120 + x, 120 + y);
        const ready = item.hasAttribute('data-release');
        pointer(cancel ? 'pointercancel' : 'pointerup', 120 + x, 120 + y);
        assert.equal(item.hasAttribute('data-dragging'), false);
        if (!cancel) item.dispatchEvent(new browser.window.MouseEvent('click', { bubbles: true, detail: 1 }));
        if (cancel) assert.ok(ready);
      });
    }
    const previousCalls = calls.length;
    await swipe(notes, -18, 0);
    await swipe(notes, 90, 0);
    await swipe(notes, -5, -90);
    await swipe(notes, -90, 0, true);
    assert.equal(calls.length, previousCalls, '短拖、反向拖、滚动和取消均不触发启动或停止');
    rejectStop = true;
    await swipe(notes, -90, 0);
    assert.deepEqual(calls.at(-1), ['app.stop', { package: 'org.demo.notes' }]);
    assert.equal(button('切换到 笔记'), notes, '停止失败时保留任务');
    rejectStop = false;
    await swipe(button('切换到 聊天'), -90, 2);
    assert.deepEqual(calls.at(-1), ['app.stop', { package: 'org.demo.chat' }]);
    assert.equal(rail.querySelector('[aria-label="切换到 聊天"]'), null);
    Object.defineProperties(area, { clientWidth: { value: 800 }, clientHeight: { value: 280 } });
    Object.defineProperty(area.querySelector('.media-frame')!, 'offsetWidth', { value: 360 });
    await act(async () => button('切换为应用图标').click());
    assert.equal(notes.querySelector('.studio-recent-window'), null);
    assert.equal(notes.querySelector('.studio-recent-label')?.textContent, '笔记');
    assert.equal(browser.window.localStorage.getItem('deviceforge.studio.recentDisplay'), 'icons');
    await act(async () => button('切换为缩略图').click());
    assert.equal(rail.style.getPropertyValue('--recent-side-space'), '220px');
    assert.equal(notes.querySelector('img')?.src, 'data:image/webp;base64,AAAA');
    await act(async () => notes.click());
    assert.deepEqual(calls.at(-1), ['app.start', { package: 'org.demo.notes' }]);
    assert.ok(button('切换到 音乐'));
    Object.defineProperty(rail, 'offsetHeight', { value: 140 });
    const source = subject.runtime.mirroringStreaming;
    const video = { codec: 'h264', format: 'annexb', width: 2400, height: 1080 } as const;
    const mirroringStreaming = { ...source, snapshot: () => ({ ...source.snapshot(), video }), subscribe: () => () => {} };
    const runtime = { ...subject.runtime, mirroringStreaming };
    await act(async () => root.render(createElement(DeviceScreen, {
      services: { ...subject, runtime }, active: true, studio,
    })));
    assert.equal(area.style.getPropertyValue('--recent-rail-height'), '140px');
    assert.equal(rail.querySelector('[aria-expanded]'), null, '横屏高度不足时仍常驻显示');
    assert.ok(rail.querySelector('.studio-recent-window'));
    const list = rail.querySelector<HTMLElement>('.studio-recents-list')!;
    Object.defineProperties(list, { clientWidth: { value: 240 }, scrollWidth: { value: 480 } });
    list.dispatchEvent(new browser.window.WheelEvent('wheel', { deltaY: 80, cancelable: true }));
    assert.equal(list.scrollLeft, 80);
    list.dispatchEvent(new browser.window.Event('scroll'));
    assert.ok(list.hasAttribute('data-before') && list.hasAttribute('data-after'));
    list.scrollLeft = 240;
    list.dispatchEvent(new browser.window.Event('scroll'));
    assert.equal(list.hasAttribute('data-after'), false);
    foreground = 'org.demo.notes';
    const mail = button('切换到 邮件');
    const beforeScroll = calls.length;
    await swipe(mail, -90, 0);
    assert.equal(calls.length, beforeScroll);
    await swipe(mail, 0, -90);
    assert.deepEqual(calls.at(-1), ['app.stop', { package: 'org.demo.mail' }]);
    assert.equal(rail.querySelector('[aria-label="切换到 邮件"]'), null);
    const beforeClear = calls.length;
    foreground = 'org.demo.maps';
    await act(async () => button('一键清除后台任务').click());
    assert.deepEqual(calls.slice(beforeClear).filter(call => Array.isArray(call) && call[0] === 'app.stop'), [
      ['app.stop', { package: 'org.demo.music' }], ['app.stop', { package: 'org.demo.books' }],
    ], '批量清理跳过刚切换到前台的应用和列表外应用');
  } finally {
    browser.window.localStorage.removeItem('deviceforge.studio.sampleOnLaunch');
    browser.window.localStorage.removeItem('deviceforge.studio.sampleOnLaunch.settings');
    browser.window.localStorage.removeItem('deviceforge.studio.recentDisplay');
    anchor.click = click;
    await act(async () => root.unmount());
    element.remove();
    await workspace.cleanup();
  }
});

test('工作台手机按键通过在线设备输入能力提交一次并拒绝旧目标', async () => {
  const { sendAndroidKey } = await import('../src/pages/devices/screen/device-keys.ts');
  const workspace = await fixture();
  try {
    const { services } = workspace;
    const snapshot = services.runtime.devices.snapshot();
    const calls: unknown[] = [];
    const operation = 'plugin.android-device.input';
    const devices = { ...services.runtime.devices,
      snapshot: () => ({ ...snapshot,
        providers: snapshot.providers.map(provider => ({ ...provider, definition: { ...provider.definition,
          capabilities: [{ id: 'input', scope: 'device', version: 1, access: 'write', operation }] } })),
        selected: { ...snapshot.selected, capabilities: [{ id: 'input', version: 1, available: true }] },
      }),
      invoke: async (args: unknown) => {
        calls.push(args);
        return { logId: 'test', data: { id: 'button', operation, status: 'succeeded', result: {} } };
      },
    };
    const subject = { ...services, runtime: { ...services.runtime, devices } } as unknown as typeof services;
    await sendAndroidKey(subject, JSON.stringify(snapshot.selection), 25, signal());
    await assert.rejects(sendAndroidKey(subject, JSON.stringify(second), 25, signal()), /已变化/);
    assert.deepEqual(calls, [{ providerId: first.providerId, generation: first.generation, deviceId: first.localId,
      capability: 'input', version: 1, input: { action: { kind: 'keyevent', key_code: 25 } } }]);
  } finally { await workspace.cleanup(); }
});

test('工作台样片、竖屏、横屏和结束投屏复用机框与画布', async () => {
  const workspace = await fixture();
  const element = browser.window.document.createElement('div');
  const root = createRoot(element);
  const { services } = workspace;
  const source = services.runtime.mirroringStreaming;
  const snapshot = source.snapshot();
  const studio = { actionTarget: null, panelOpen: false, setPanelOpen() {} };
  const render = async (video: typeof snapshot.video) => {
    const mirroringStreaming = { ...source, snapshot: () => ({ ...snapshot, video }), subscribe: () => () => {} };
    const runtime = { ...services.runtime, mirroringStreaming };
    await act(async () => root.render(createElement(DeviceScreen, { services: { ...services, runtime }, active: false, studio })));
  };
  try {
    await render(null);
    const frame = element.querySelector<HTMLElement>('.media-frame');
    const screen = frame?.querySelector('.media-frame-screen');
    const canvas = screen?.querySelector('canvas');
    assert.ok(frame && screen && canvas && screen.querySelector('img'));
    const metal = frame.firstElementChild;
    assert.ok(metal && metal.classList.contains('rounded-[40px]'));
    assert.match(metal.className, /linear-gradient.*#575963.*#c9ccd4.*#6b6e78.*#383640.*#b0b0ba.*#4f4f54/);
    assert.ok(metal.firstElementChild?.classList.contains('rounded-[38px]'));
    assert.ok(screen.classList.contains('rounded-[33px]!'));
    const outer = frame.className;
    const inner = screen.className;
    const portrait = { codec: 'h264', format: 'annexb', width: 1080, height: 2400 } as const;
    for (const video of [portrait, { ...portrait, width: 2400, height: 1080 }, null]) {
      await render(video);
      assert.equal(element.querySelector('.media-frame'), frame);
      assert.equal(frame.firstElementChild, metal);
      assert.equal(frame.className, outer);
      assert.equal(screen.className, inner);
      assert.equal(frame.style.getPropertyValue('--studio-screen-inset'), '9px');
      assert.equal(frame.dataset.orientation, video && video.width > video.height ? 'landscape' : 'portrait');
      if (frame.dataset.orientation === 'landscape') assert.ok(frame.closest('.media-canvas-area')?.parentElement?.classList.contains('pt-[60px]'));
      assert.equal(screen.querySelector('canvas'), canvas);
      assert.equal(canvas.hidden, !video);
      assert.equal(!!screen.querySelector('img'), !video);
      assert.equal(!!screen.querySelector('svg[aria-label^="当前为演示画面"]'), !video);
    }
  } finally {
    await act(async () => root.unmount());
    await workspace.cleanup();
  }
});

test('设备原生复制不要求键盘直连；写入被拒时兼容复制，重新开启不同步旧内容', async t => {
  const { useMediaClipboard } = await import('../plugins/device-views/src/pages/devices/screen/use-media-clipboard.ts');
  const { document, navigator } = browser.window;
  const target = document.createElement('div');
  document.body.append(target);
  const root = createRoot(target);
  const copied: string[] = [];
  const replace = (object: object, name: string, value: unknown) => {
    const original = Object.getOwnPropertyDescriptor(object, name);
    Object.defineProperty(object, name, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(object, name, original);
      else Reflect.deleteProperty(object, name);
    });
  };
  replace(document, 'hasFocus', () => true);
  replace(navigator, 'clipboard', { writeText: async () => { throw new Error('denied'); } });
  replace(document, 'execCommand', (action: string) => {
    const field = document.activeElement;
    if (action !== 'copy' || !(field instanceof browser.window.HTMLTextAreaElement)) return false;
    copied.push(field.value.slice(field.selectionStart, field.selectionEnd));
    return true;
  });
  type Snapshot = Parameters<typeof useMediaClipboard>[0]['clipboard'];
  function Fixture({ enabled, clipboard }: { enabled: boolean; clipboard: Snapshot }) {
    const { message } = useMediaClipboard({ active: true, ready: true, enabled, identity: 'session',
      ownershipRevision: 7, focused: () => false, enqueue() {}, clipboard });
    return createElement('span', null, message);
  }
  const render = (enabled: boolean, clipboard: Snapshot) =>
    act(async () => root.render(createElement(Fixture, { enabled, clipboard })));
  try {
    await render(true, null);
    await render(true, { sequence: 1, text: '设备复制🙂', controlRevision: 7 });
    assert.match(target.textContent, /已同步/);
    const ignored = { sequence: 2, text: '已关闭', controlRevision: 7 };
    await render(false, ignored);
    await render(true, ignored);
    assert.deepEqual(copied, ['设备复制🙂']);
    assert.equal(document.querySelector('textarea'), null);
  } finally {
    await act(async () => root.unmount());
    target.remove();
  }
});

test('底栏自定义可交换位置、保存插件快捷操作，插件退出不重建画面', async () => {
  const f = await fixture();
  const storage = browser.window.localStorage;
  const key = 'deviceforge.studio.dock.v1';
  const calls: unknown[] = [];
  try {
    const entry = f.pointOwner.contribute({
      id: 'deviceforge_devices.quick-test', point: { id: 'deviceforge_device_views.dock-actions', version: '1' },
      data: { title: '快捷测试', icon: 'zap' }, payload: (input: { reference: unknown }) => calls.push(input.reference),
    });
    const { element } = await f.open('screen', screenWorkbenchTarget(first));
    const canvas = element.querySelector('canvas');
    const more = element.querySelector<HTMLButtonElement>('[aria-label="更多工具"]')!;
    await act(async () => { more.dispatchEvent(new browser.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    const click = async (selector: string, title: string) => {
      const button = [...browser.window.document.querySelectorAll<HTMLElement>(selector)].find(b => b.textContent?.startsWith(title));
      assert.ok(button, title);
      await act(async () => button.click());
    };
    await click('.dock-menu [role="menuitem"]', '自定义快捷键');
    await click('.dock-options button', '音量加');
    await click('.dock-preview button', '音量减');
    await click('.dock-categories button', '插件');
    await click('.dock-options button', '快捷测试');
    const slots = browser.window.document.querySelectorAll<HTMLButtonElement>('.dock-preview button');
    await act(async () => {
      slots[1]!.dispatchEvent(new browser.window.KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true }));
    });
    assert.equal(slots[2]!.getAttribute('aria-pressed'), 'true');
    assert.equal(slots[2]!.textContent, '快捷测试');
    await click('.dock-footer button', '完成');
    assert.deepEqual(JSON.parse(storage.getItem(key)!).slice(0, 3), ['音量加', '静音', 'plugin:deviceforge_devices.quick-test']);
    await click('[data-studio-dock] button[aria-label="快捷测试"]', '');
    assert.deepEqual(calls, [first]);
    await act(async () => { await entry.dispose(); });
    assert.equal(element.querySelector('[aria-label="快捷测试"]'), null);
    assert.equal(element.querySelector('canvas'), canvas);
  } finally {
    storage.removeItem(key);
    await f.cleanup();
  }
});

test('适应窗口胶囊旁替换为投屏参数按钮，打开浮层不重建画面或调用投屏服务', async () => {
  const storage = browser.window.localStorage;
  const key = 'deviceforge.studio.backdrop';
  const previous = storage.getItem(key);
  storage.setItem(key, 'off');
  const workspace = await fixture();
  try {
    const screen = await workspace.open('screen', screenWorkbenchTarget(first));
    const canvas = screen.element.querySelector('canvas');
    const toggle = screen.element.querySelector<HTMLButtonElement>('[aria-label="投屏参数"]');
    assert.ok(canvas && toggle);
    const dock = screen.element.querySelector('[aria-label="画布操作"]');
    assert.ok(dock && dock.classList.contains('bg-card'), '底栏应跟随主题卡片底色');
    const navigation = dock.querySelector('[aria-label="设备导航"]');
    assert.equal(navigation, dock.children[1]);
    assert.deepEqual([...navigation!.querySelectorAll('button')].map((button) => button.ariaLabel), ['返回', '主屏', '最近任务']);
    assert.ok(dock.querySelector('[aria-label="更多工具"]'));
    assert.equal(screen.element.querySelectorAll('[aria-label="打开设备应用"]').length, 1);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.ok(screen.element.querySelector('.workbench-rail[hidden][inert]'));
    const requests = [...workspace.requests];
    const back = navigation!.querySelector<HTMLButtonElement>('[aria-label="返回"]');
    assert.equal(back?.getAttribute('aria-disabled'), 'true');
    await act(async () => back!.focus());
    assert.match(browser.window.document.querySelector('[role="tooltip"]')?.textContent ?? '', /返回.*按键输入能力/);
    await act(async () => { back!.click(); back!.blur(); });
    const zoom = screen.element.querySelector<HTMLSelectElement>('select[aria-label="画面缩放"]');
    assert.ok(zoom);
    const original = zoom.value;
    for (const value of ['1.25', '1', original]) {
      await act(async () => { zoom.value = value; zoom.dispatchEvent(new browser.window.Event('change', { bubbles: true })); });
      assert.equal(zoom.value, value);
      if (value === '1.25') assert.ok(canvas.closest('.media-canvas-area')?.parentElement?.classList.contains('pt-[60px]'));
      assert.equal(screen.element.querySelector('canvas'), canvas);
    }
    await act(async () => toggle.click());
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    const sample = screen.element.querySelector('img[alt="设备样片，非实时画面"]');
    assert.ok(sample);
    const clock = screen.element.querySelector('svg[aria-label^="当前为演示画面"]');
    assert.ok(clock);
    assert.match(clock.textContent ?? '', /\d{2}:\d{2}.*月.*日.*星期.*当前为演示画面/);
    const blocked = screen.element.querySelector<HTMLButtonElement>('[aria-label="设备画面操作"] button[aria-describedby]');
    assert.ok(blocked?.disabled);
    assert.match(screen.element.querySelector('[aria-label="设备画面操作"] [role="status"]')?.textContent ?? '', /投屏服务不可用/);
    assert.ok(screen.element.querySelector('.bg-studio-stage'));
    assert.ok(dock.classList.contains('bg-card'), '关闭浮层后底栏应保留主题底色');
    assert.equal(dock.children[1], navigation);
    assert.ok(screen.element.querySelector('[role="dialog"][aria-label="投屏参数面板"]'));
    assert.equal(screen.element.querySelector('[aria-label="投屏快捷控制"]'), null);
    await act(async () => toggle.click());
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(screen.element.querySelector('img[alt="设备样片，非实时画面"]'), sample);
    assert.equal(screen.element.querySelector('[role="dialog"][aria-label="投屏参数面板"]'), null);
    assert.equal(screen.element.querySelector('[aria-label="显示投屏背景"]'), null);
    assert.equal(screen.element.querySelector('canvas'), canvas);
    assert.deepEqual(workspace.requests, requests);
  } finally {
    if (previous === null) storage.removeItem(key);
    else storage.setItem(key, previous);
    await workspace.cleanup();
  }
});

test('旧应用插件停用或重新加载不打断应用抽屉', async () => {
  let attempts = 0;
  const f = await fixture(async () => { attempts++; throw new Error('不应挂载旧面板'); });
  try {
    const screen = await f.open('screen', screenWorkbenchTarget(first));
    const trigger = screen.element.querySelector<HTMLButtonElement>('[aria-label="打开设备应用"]');
    assert.ok(trigger);
    await act(async () => trigger.click());
    const search = screen.element.querySelector('[aria-label="搜索应用"]');
    assert.ok(search);
    await act(async () => f.stopApps());
    await act(async () => f.reloadApps());
    assert.equal(screen.element.querySelector('[aria-label="搜索应用"]'), search);
    assert.equal(attempts, 0);
  } finally { await f.cleanup(); }
});

test('工作台只通过抽屉管理应用，保留画布和画面参数', async () => {
  const f = await fixture(undefined, false, true);
  try {
    f.registry.access({ pluginId: 'deviceforge_devices', generation: 1, signal: f.context.signal }).open({
      instanceId: DEVICE_APPS_INSTANCE_ID, workspaceId: 'deviceforge_devices.workspace',
      provider: DEVICE_APPS_VIEW, target: deviceTarget(first), visible: false,
    });
    const screen = await f.open('screen', screenWorkbenchTarget(first));
    const canvas = screen.element.querySelector('canvas');
    assert.ok(canvas);
    assert.equal(screen.element.querySelector('[data-product-section="apps"]'), null, '打开应用页签前不挂载应用业务');
    const apps = [...screen.element.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((tab) => tab.textContent === '应用');
    const params = [...screen.element.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((tab) => tab.textContent === '画面参数');
    assert.ok(params); assert.equal(apps, undefined);
    const requests = [...f.requests];
    const openApps = screen.element.querySelector<HTMLButtonElement>('[aria-label="打开设备应用"]');
    assert.ok(openApps);
    await act(async () => openApps.click());
    assert.equal(openApps.getAttribute('aria-expanded'), 'true');
    const launcher = screen.element.querySelector('[role="dialog"][aria-label="设备应用"]');
    const search = launcher?.querySelector('input[aria-label="搜索应用"]');
    assert.ok(search);
    await act(async () => { search.dispatchEvent(new browser.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    assert.equal(openApps.getAttribute('aria-expanded'), 'false');
    await act(async () => openApps.click());
    const drawer = screen.element.querySelector<HTMLElement>('[data-app-launcher]')!;
    const clickBackground = () => act(async () => {
      drawer.dispatchEvent(new browser.window.PointerEvent('pointerdown', { bubbles: true }));
      drawer.focus();
      drawer.click();
    });
    await clickBackground();
    assert.ok(document.activeElement === drawer);
    assert.equal(openApps.getAttribute('aria-expanded'), 'true');
    assert.equal(drawer.querySelector('[aria-label="启动应用时自动采样"]'), null);
    await act(async () => drawer.querySelector<HTMLButtonElement>('[aria-label="应用设置"]')!.click());
    await clickBackground();
    assert.ok(drawer.querySelector('[aria-label="启动应用时自动采样"]'));
    assert.equal(drawer.querySelector('[aria-label="搜索应用"]'), null);
    assert.equal(screen.element.textContent?.includes('管理应用'), false);
    await act(async () => { params.dispatchEvent(new browser.window.PointerEvent('pointerdown', { bubbles: true })); });
    assert.equal(openApps.getAttribute('aria-expanded'), 'false');
    await act(async () => params.click());
    assert.equal(screen.element.querySelector('canvas'), canvas);
    assert.ok(f.requests.slice(requests.length).every((request) => request.method === 'GET'));
    const stage = screen.element.querySelector('.device-workbench');
    assert.ok(stage?.classList.contains('grid-cols-[minmax(0,1fr)]'));
    assert.ok(stage?.parentElement?.classList.contains('@container/device-screen'));
    const rail = screen.element.querySelector('.workbench-rail');
    assert.ok(rail && rail.classList.contains('absolute'));
    assert.ok(screen.element.querySelector('[aria-label="设备导航"]'));
    const close = screen.element.querySelector<HTMLButtonElement>('[aria-label="关闭画面工具"]');
    assert.ok(close);
    await act(async () => close.click());
    assert.ok(rail.hasAttribute('hidden'));
    assert.equal(screen.element.querySelector('canvas'), canvas);
    assert.equal(screen.element.querySelector('[aria-label="插件插槽：由插件在此渲染工具"]'), null);
    const origins: HostContext[] = [];
    f.services.runtime.webPlugins.register({ id: DEVICES_PLUGIN_ID, trusted: true, plugin: {
      id: DEVICES_PLUGIN_ID, version: '0.1.0', apiVersion: 2, panels: [],
      activate: async (context) => { origins.push(context); },
    } });
    await f.services.runtime.webPlugins.load(DEVICES_PLUGIN_ID);
    const extensions = origins[0]?.extensions; assert.ok(extensions);
    await act(async () => params.click());
    await act(async () => { extensions.emitEvent(DEVICE_WORKBENCH_PANE_EVENT, { screenInstanceId: 'another-screen', pane: 'apps' }); });
    assert.equal(screen.element.querySelector('.device-workbench')?.getAttribute('data-pane'), 'params');
    await act(async () => { extensions.emitEvent(DEVICE_WORKBENCH_PANE_EVENT, { screenInstanceId: screen.id, pane: 'apps' }); });
    assert.equal(openApps.getAttribute('aria-expanded'), 'true');
    assert.equal(screen.element.querySelector('canvas'), canvas);
    assert.equal(screen.element.querySelectorAll('[data-product-section="apps"]').length, 0);
    await act(async () => { await f.stopAndroid(); });
    assert.equal(screen.element.querySelector('canvas'), null);
    assert.equal(screen.element.querySelector('[data-app-launcher]'), null);
    await act(async () => { extensions.emitEvent(DEVICE_WORKBENCH_PANE_EVENT, { screenInstanceId: screen.id, pane: 'apps' }); });
    assert.ok(screen.element.querySelector('[data-app-launcher]'), '设备在线但未投屏时仍可从工具打开应用');
  } finally { await f.cleanup(); }
});

test('设备业务根视图切换设备时保留画布，不重复创建应用或自动发现', async () => {
  const f = await fixture();
  const document = browser.window.document;
  const element = document.createElement('div');
  document.body.append(element);
  const prototype = browser.window.HTMLDialogElement.prototype;
  const originalShow = Object.getOwnPropertyDescriptor(prototype, 'showModal');
  const originalClose = Object.getOwnPropertyDescriptor(prototype, 'close');
  Object.defineProperty(prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(prototype, 'close', { configurable: true, value(this: HTMLDialogElement) {
    this.open = false; this.dispatchEvent(new browser.window.Event('close'));
  } });
  try {
    assert.ok(f.context.ui?.mount);
    const ui: UiAccess = { ...f.registry.access({ pluginId: DEVICES_PLUGIN_ID, generation: 1, signal: f.context.signal }), mount: f.context.ui.mount };
    const context = await f.deviceContext(ui);
    const plugin = createDevicesPlugin({ id: DEVICES_PLUGIN_ID, version: '0.1.0', apiVersion: 2 });
    assert.ok(plugin.activate); await plugin.activate(context);
    ui.setVisible(DEVICE_WORKBENCH_INSTANCE_ID, true);
    const root = f.registry.resolveView(DEVICE_WORKBENCH_INSTANCE_ID);
    assert.ok(root);
    let release: Dispose = () => {};
    await act(async () => { release = await root.definition.mount(element, context, root.instance); });
    f.mounted.add(release);
    const canvas = element.querySelector('canvas');
    assert.ok(canvas);
    assert.equal(element.querySelectorAll('[data-product-page="devices"]').length, 1);
    assert.equal(element.querySelectorAll('[data-product-section="apps"]').length, 0);
    assert.ok(element.querySelector('nav[aria-label="设备工具"] a[href="#/performance"]'));
    assert.ok(element.querySelector('nav[aria-label="设备工具"] a[href="#/terminal"]'));
    const more = element.querySelector<HTMLButtonElement>('[aria-label="画布操作"] button[aria-label="更多工具"]');
    const capabilitiesButton = element.querySelector<HTMLButtonElement>('button[aria-label="设备工具和高级操作"]');
    assert.ok(more && capabilitiesButton);
    assert.equal(element.querySelector('button[aria-label="投屏设置"]'), null);
    const paramsButton = element.querySelector<HTMLButtonElement>('button[aria-label="投屏参数"]');
    assert.ok(paramsButton && paramsButton.querySelector('svg'));
    await act(async () => paramsButton.click());
    assert.ok(element.querySelector('[role="dialog"][aria-label="投屏参数面板"]'));
    assert.equal(element.querySelector('aside[aria-label="当前设备"] [data-tools-open]'), null);
    assert.equal(element.querySelector('canvas'), canvas);
    await act(async () => paramsButton.click());
    assert.equal(capabilitiesButton.disabled, false);
    const switchButton = element.querySelector<HTMLButtonElement>('aside button[aria-label="切换设备"]');
    const dialog = element.querySelector('dialog');
    assert.ok(switchButton && dialog); assert.equal(dialog.open, false);
    const requests = [...f.requests];
    await act(async () => switchButton.click());
    assert.equal(dialog.open, false);
    assert.equal(switchButton.getAttribute('aria-expanded'), 'true');
    assert.ok(element.querySelector('input[aria-label="筛选切换设备"]'));
    assert.equal(element.querySelector('canvas'), canvas);
    assert.deepEqual(f.requests, requests);
    await act(async () => switchButton.click());
    assert.equal(switchButton.getAttribute('aria-expanded'), 'false');
    assert.equal(dialog.open, false);
    assert.equal(element.querySelector('canvas'), canvas);
    await act(async () => { more.dispatchEvent(new browser.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    const connectButton = [...browser.window.document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent === '连接设备');
    assert.ok(connectButton);
    await act(async () => connectButton.click());
    assert.ok(element.querySelector('[data-product-section="devices-connect"]'), '连接工具必须打开真实业务表单而不是目录');
    assert.equal(element.querySelectorAll('dialog[open]').length, 1);
    assert.equal(dialog.open, true);
    const closeConnection = element.querySelector<HTMLButtonElement>('button[aria-label="关闭连接与断开设备"]');
    assert.ok(closeConnection);
    await act(async () => closeConnection.click());
    await act(async () => capabilitiesButton.click());
    assert.ok(element.querySelector('[data-product-section="device-capabilities"]'));
    assert.equal(element.querySelectorAll('dialog[open]').length, 1);
    await act(async () => ui.setVisible(DEVICE_WORKBENCH_INSTANCE_ID, false));
    assert.equal(element.querySelectorAll('dialog[open]').length, 0);
    assert.equal(ui.snapshot().instances.find((item) => item.provider?.pluginId === DEVICE_SCREEN_VIEW.pluginId)?.visible, false);
    assert.ok(f.requests.every((request) => request.method === 'GET'));
    for (const label of ['添加功能', '编辑布局', '停靠方式']) assert.equal(element.textContent?.includes(label), false);
  } finally {
    await f.cleanup();
    if (originalShow) Object.defineProperty(prototype, 'showModal', originalShow); else Reflect.deleteProperty(prototype, 'showModal');
    if (originalClose) Object.defineProperty(prototype, 'close', originalClose); else Reflect.deleteProperty(prototype, 'close');
  }
});
