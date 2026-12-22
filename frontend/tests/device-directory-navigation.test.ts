import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import type {
  DeviceProviderInfo, DeviceRef, DeviceSnapshot, Dispose, HostContext, HostEvent, JsonValue, UiAccess,
} from '../src/plugin-sdk/index.ts';
import { createWorkspaceRegistry } from '../src/plugins/workspace/index.ts';
import {
  DEVICE_APPS_VIEW, DEVICE_DIRECTORY_INSTANCE_ID, DEVICE_SCREEN_VIEW, DEVICE_WORKBENCH_INSTANCE_ID,
  DEVICE_WORKBENCH_VIEW_ID, DEVICES_PLUGIN_ID, DEVICES_WORKSPACE_ID, deviceTarget,
} from '../plugins/devices/src/contracts.ts';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';
import { createWorkbenchControls } from '../plugins/devices/src/workbench-controls.ts';
import { deferred } from './fixtures.ts';

const reference: DeviceRef = { providerId: 'directory_provider', generation: 'provider-1', localId: 'device-1' };
const provider: DeviceProviderInfo = { id: reference.providerId, generation: reference.generation, version: '1.0.0',
  definition: { apiVersion: 3, platform: '测试平台', discoverOperation: 'directory_provider.discover', capabilities: [] } };

async function fixture(withSwitcher = false, initial = false, refreshProviders?: () => Promise<never>) {
  const imports = registerCompositionStartupImports();
  const browser = new JSDOM('<!doctype html><html><body><main id="root"></main></body></html>', {
    url: 'http://127.0.0.1:7031/#/devices', pretendToBeVisual: true,
  });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: browser.window, document: browser.window.document, navigator: browser.window.navigator,
    HTMLElement: browser.window.HTMLElement, Element: browser.window.Element, Node: browser.window.Node,
    HTMLInputElement: browser.window.HTMLInputElement, HTMLButtonElement: browser.window.HTMLButtonElement,
    HTMLSelectElement: browser.window.HTMLSelectElement, HTMLFormElement: browser.window.HTMLFormElement,
    DocumentFragment: browser.window.DocumentFragment, NodeFilter: browser.window.NodeFilter,
    MutationObserver: browser.window.MutationObserver, CustomEvent: browser.window.CustomEvent,
    getComputedStyle: browser.window.getComputedStyle.bind(browser.window),
    requestAnimationFrame: browser.window.requestAnimationFrame.bind(browser.window),
    cancelAnimationFrame: browser.window.cancelAnimationFrame.bind(browser.window), IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  Object.defineProperty(browser.window.HTMLDialogElement.prototype, 'showModal', { configurable: true,
    value(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(browser.window.HTMLDialogElement.prototype, 'close', { configurable: true,
    value(this: HTMLDialogElement) { this.open = false; this.dispatchEvent(new browser.window.Event('close')); } });
  const { installPublicUi } = await import('../src/app/public-ui.ts');
  const removeUi = installPublicUi();
  const { createRoot } = await import('react-dom/client');
  const { DeviceWorkbench } = await import('../plugins/devices/src/workbench.tsx');
  const { createWorkbenchChildren } = await import('../plugins/devices/src/workbench-children.ts');
  const lifetime = new AbortController(), registry = createWorkspaceRegistry();
  const access = registry.access({ pluginId: DEVICES_PLUGIN_ID, generation: 1, signal: lifetime.signal });
  const states = new Map<string, JsonValue>();
  const listeners = new Map<string, Set<(event: HostEvent) => void>>();
  const deviceListeners = new Set<(snapshot: DeviceSnapshot) => void>();
  const operationListeners = new Set<() => void>(), requests: string[] = [];
  const cleanup = new Set<Dispose>(), pendingCleanup = new Set<Promise<void>>();
  const unavailable = async (): Promise<never> => { requests.push('forbidden'); throw new Error('目录导航单元不能执行真实业务'); };
  const device = { reference, state: 'online' as const, model: '导航测试设备', capabilities: [] };
  const other = { ...device, reference: { ...reference, localId: 'device-2' }, model: '备用设备' };
  const offline = { ...device, reference: { ...reference, localId: 'device-3' }, model: '离线设备', state: 'offline' as const };
  let snapshot: DeviceSnapshot = { providers: [provider], directories: [{ provider, devices: withSwitcher ? [device, other, offline] : [device],
    observedAt: 1000, discoveryJobId: 'fixture-history' }], selected: initial ? null : device, selection: initial ? null : reference };
  const selections: (DeviceRef | null)[] = [], messages: JsonValue[] = [];
  let failSelection = false;
  const ui: UiAccess = {
    ...access,
    async mount(instanceId, target, signal) {
      signal.throwIfAborted();
      const resolved = registry.resolveView(instanceId);
      assert.ok(resolved, `公开挂载必须取得当前实例：${instanceId}`);
      const childSignal = AbortSignal.any([signal, resolved.instance.signal, lifetime.signal]);
      const surface = browser.window.document.createElement('div'); target.append(surface);
      const release = await resolved.definition.mount(surface, { ...context, signal: childSignal }, resolved.instance);
      let disposed = false;
      const close = async () => {
        if (disposed) return;
        disposed = true;
        childSignal.removeEventListener('abort', aborted); cleanup.delete(close);
        try { await release(); } finally { surface.remove(); }
      };
      const aborted = () => {
        const pending = Promise.resolve().then(close); pendingCleanup.add(pending);
        void pending.finally(() => { pendingCleanup.delete(pending); });
      };
      cleanup.add(close);
      childSignal.addEventListener('abort', aborted, { once: true });
      if (childSignal.aborted) await close();
      return close;
    },
  };
  const context: HostContext = {
    apiVersion: 2, signal: lifetime.signal, ui, listOperations: async () => ({ data: [], logId: null }),
    subscribeOperations(listener) { const notify = () => listener([]); operationListeners.add(notify);
      return () => { operationListeners.delete(notify); }; },
    submit: unavailable, getJob: unavailable, cancelJob: unavailable, onDispose: (release) => release,
    devices: { snapshot: () => snapshot,
      subscribe(listener) { deviceListeners.add(listener); return () => { deviceListeners.delete(listener); }; },
      select(target) {
        if (!withSwitcher) { requests.push('select'); return; }
        selections.push(target);
        if (failSelection) throw new Error('切换失败');
        if (target) assert.deepEqual(target, other.reference);
        snapshot = { ...snapshot, selection: target, selected: target ? other : null };
        for (const notify of deviceListeners) notify(snapshot);
      }, refreshProviders: refreshProviders ?? (initial ? async () => ({ data: snapshot.providers, logId: null }) : unavailable),
      refreshDirectories: unavailable,
      refreshProvider: initial ? async () => ({ data: snapshot.directories[0]!, logId: null }) : unavailable, invoke: unavailable },
    services: { catalog: () => [], diagnostics: () => [], whenAvailable: () => () => {}, callTyped: unavailable,
      async call(ref, data) {
        assert.deepEqual(ref, { id: 'host.message', version: '1' });
        messages.push(data);
        return { data: { id: 'test' }, logId: null };
      } },
    extensions: { catalog: () => ({ components: [], modules: [], commands: [], services: [] }),
      executeCommand: unavailable, callService: unavailable,
      subscribeEvent(name, listener) {
        let group = listeners.get(name); if (!group) { group = new Set(); listeners.set(name, group); }
        group.add(listener); return () => { group.delete(listener); };
      },
      emitEvent(name, data) {
        const event: HostEvent = { name, data, pluginId: DEVICES_PLUGIN_ID, generation: 1 };
        for (const listener of [...listeners.get(name) ?? []]) listener(event);
      },
      getState: (key) => states.get(key), setState: (key, value) => { states.set(key, structuredClone(value)); },
      subscribeState: () => () => {},
    },
  };
  access.register({ workspaces: [{ id: DEVICES_WORKSPACE_ID, title: '设备' }], views: [
    { id: DEVICE_WORKBENCH_VIEW_ID, title: '设备工作台', mount: unavailable },
  ] });
  for (const view of [DEVICE_SCREEN_VIEW, DEVICE_APPS_VIEW]) registry.access({
    pluginId: view.pluginId, generation: 1, signal: lifetime.signal,
  }).register({ views: [{ id: view.viewId, title: '测试子视图', mount: async (target) => {
    const label = browser.window.document.createElement('div'); label.setAttribute('aria-label', '画面子视图');
    target.append(label); return () => { label.remove(); };
  } }] });
  ui.open({ instanceId: DEVICE_WORKBENCH_INSTANCE_ID, workspaceId: DEVICES_WORKSPACE_ID,
    provider: { pluginId: DEVICES_PLUGIN_ID, viewId: DEVICE_WORKBENCH_VIEW_ID }, target: deviceTarget(snapshot.selection), visible: true });
  const resolved = registry.resolveView(DEVICE_WORKBENCH_INSTANCE_ID); assert.ok(resolved);
  let parent = resolved.instance, children = createWorkbenchChildren(context, parent);
  const element = browser.window.document.getElementById('root'); assert.ok(element);
  const root = createRoot(element);
  const controls = createWorkbenchControls(context);
  const render = async () => { await act(async () => { root.render(createElement(DeviceWorkbench, {
    key: parent.snapshot().generation, context, instance: parent, children, controls,
  })); }); };
  await render();
  const header = browser.window.document.createElement('header');
  let releaseHeader: Dispose = () => {};
  if (withSwitcher) {
    const { mountDeviceHeader } = await import('../plugins/devices/src/header.tsx');
    browser.window.document.body.prepend(header);
    await act(async () => {
      const releases = (['context', 'tools', 'primary'] as const).map((placement) => {
        const slot = header.ownerDocument.createElement('div');
        header.append(slot);
        return mountDeviceHeader(slot, context, controls, placement);
      });
      releaseHeader = async () => { for (const release of releases) await release(); };
    });
  }
  const button = (name: string | RegExp, within: ParentNode = element) => {
    const found = [...within.querySelectorAll<HTMLButtonElement>('button')].find((item) => {
      const label = item.getAttribute('aria-label') ?? item.textContent?.trim() ?? '';
      return typeof name === 'string' ? label === name : name.test(label);
    });
    assert.ok(found, `缺少导航按钮：${name}`); return found;
  };
  return {
    element, ui, states, requests, header, button, selections, messages,
    fail() { failSelection = true; },
    replaceGeneration() { snapshot = { ...snapshot, providers: [{ ...provider, generation: 'provider-2' }] }; },
    async disconnectOther() {
      await act(async () => {
        snapshot = { ...snapshot, directories: snapshot.directories.map((entry) => ({ ...entry, devices: [device, offline] })) };
        for (const notify of deviceListeners) notify(snapshot);
      });
    },
    async key(key: string) {
      await act(async () => { browser.window.document.activeElement?.dispatchEvent(new browser.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
    },
    screenId: () => children.screenInstanceId,
    async click(name: string | RegExp, within?: ParentNode) { await act(async () => { button(name, within).click(); }); },
    async query(value: string, label = '搜索设备') {
      const input = element.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`); assert.ok(input);
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(browser.window.HTMLInputElement.prototype, 'value')?.set;
        assert.ok(setter); setter.call(input, value); input.dispatchEvent(new browser.window.Event('input', { bubbles: true }));
      });
    },
    async nextTarget() {
      await act(async () => {
        children.dispose();
        ui.setTarget(DEVICE_WORKBENCH_INSTANCE_ID, deviceTarget({ ...reference, localId: 'device-2' }));
        const changed = registry.resolveView(DEVICE_WORKBENCH_INSTANCE_ID); assert.ok(changed);
        parent = changed.instance; children = createWorkbenchChildren(context, parent);
        root.render(createElement(DeviceWorkbench, { key: parent.snapshot().generation, context, instance: parent, children, controls }));
      });
    },
    async hideBeforeSubscription() {
      const previous = parent;
      parent = {
        signal: previous.signal,
        snapshot: previous.snapshot,
        subscribeVisibility(listener) {
          ui.setVisible(DEVICE_WORKBENCH_INSTANCE_ID, false);
          return previous.subscribeVisibility(listener);
        },
      };
      await render();
    },
    async setVisible(visible: boolean) {
      await act(async () => { ui.setVisible(DEVICE_WORKBENCH_INSTANCE_ID, visible); });
    },
    async dispose() {
      try {
        await act(async () => {
          await releaseHeader(); children.dispose(); root.unmount(); lifetime.abort();
          await Promise.all([...cleanup].map((release) => release()));
          await Promise.all([...pendingCleanup]);
        });
        assert.equal(deviceListeners.size, 0); assert.equal(operationListeners.size, 0);
        assert.ok([...listeners.values()].every((group) => group.size === 0));
        assert.deepEqual(requests, [], '导航与草稿恢复不得读取设备目录或执行业务');
      } finally {
        registry.dispose(); await removeUi(); imports.dispose(); browser.window.close();
        for (const [name, descriptor] of saved) {
          if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name);
        }
      }
    },
  };
}

test('Studio 单条采样保留时间，切换指标仅更新趋势，换机时可核对当前机的三项读数', async () => {
  const sample = await fixture();
  const { DeviceReadings, CurrentReadings } = await import('../plugins/devices/src/device-readings.tsx');
  const { createRoot } = await import('react-dom/client');
  const surface = sample.element.ownerDocument.createElement('div');
  const root = createRoot(surface);
  const latest = { time: 2000, fps: 60, cpu: 23, memory: 864 };
  try {
    await act(async () => root.render(createElement(DeviceReadings, { samples: [latest] })));
    assert.equal(surface.querySelector('time')?.dateTime, new Date(latest.time).toISOString());
    assert.equal(surface.querySelector('svg'), null);
    const samples = [{ ...latest, time: 1000, fps: 0 }, latest];
    await act(async () => root.render(createElement(DeviceReadings, { samples })));
    assert.match(surface.querySelector('svg')?.getAttribute('aria-label') ?? '', /帧率趋势/);
    await sample.click(/^CPU/, surface);
    assert.match(surface.querySelector('svg')?.getAttribute('aria-label') ?? '', /CPU趋势/);
    assert.equal(surface.querySelectorAll('svg').length, 1);
    await act(async () => root.render(createElement(CurrentReadings, { samples })));
    assert.match(surface.textContent ?? '', /当前设备.*60\.0 fps.*23\.0 %.*864 MiB/);
    const stream = [110, 125].map((value, i) => ({ time: 1000 + i * 1000, pid: 23,
      metrics: [{ id: 'cpu_percent', label: '进程 CPU', scope: 'process' as const, unit: '%', value }] }));
    await act(async () => root.render(createElement(DeviceReadings, { samples: stream })));
    assert.match(surface.querySelector('svg')?.getAttribute('aria-label') ?? '', /进程 CPU趋势.*125/);
    assert.doesNotMatch(surface.textContent ?? '', /MiB|帧率/);
    await act(async () => root.render(createElement(CurrentReadings, { samples: stream })));
    assert.match(surface.textContent ?? '', /进程 CPU.*125.0 %/);
    await act(async () => root.render(createElement(CurrentReadings, { samples: [] })));
    assert.equal(surface.childElementCount, 0);
  } finally {
    await act(async () => root.unmount());
    await sample.dispose();
  }
});

test('Studio 首次选机在设备索引完成，确认前不挂载画面，不提交动作，取消归焦候选', async () => {
  const sample = await fixture(true, true);
  try {
    const { element, header, click, button, selections, messages } = sample;
    assert.equal(element.querySelector('aside h2')?.textContent, '选择设备');
    assert.match(element.querySelector('[aria-label="设备画布"]')?.textContent ?? '', /等待选择设备/);
    assert.equal(element.querySelector('[aria-label="画面子视图"]'), null);
    assert.equal(button(/^离线设备/).disabled, true);
    await click('选择设备', header);
    assert.equal(element.ownerDocument.activeElement, element.querySelector('input[aria-label="筛选设备"]'));
    await click(/^备用设备/);
    assert.ok(button(/^备用设备/).classList.contains('bg-studio-selected'));
    assert.ok(button('使用 备用设备').classList.contains('bg-studio-lime'));
    assert.match(element.querySelector('[aria-label="设备画布"]')?.textContent ?? '', /device-2/);
    assert.doesNotMatch(element.textContent ?? '', /中断当前会话|清除选择/);
    await click('取消');
    assert.equal(element.ownerDocument.activeElement, button(/^备用设备/));
    await click(/^备用设备/);
    await sample.key('Escape');
    assert.doesNotMatch(element.textContent ?? '', /使用 备用设备/);
    assert.deepEqual(selections, []);
    await click(/^备用设备/);
    await click('使用 备用设备');
    assert.deepEqual(selections, [{ ...reference, localId: 'device-2' }]);
    assert.deepEqual(messages, [{ action: 'publish', level: 'success', title: '已选择设备' }]);
    await sample.nextTarget();
    assert.equal(element.querySelector('aside h2')?.textContent, '备用设备');
    assert.ok(element.querySelector('[aria-label="画面子视图"]'));
    assert.equal(element.querySelector('[aria-label="性能趋势"]'), null);
  } finally { await sample.dispose(); }
});

test('Studio 首选候选掉线及离开工作台时撤销，目录换代后确认不会切入旧设备', async () => {
  const sample = await fixture(true, true);
  try {
    await sample.click(/^备用设备/);
    await sample.disconnectOther();
    assert.match(sample.element.textContent ?? '', /设备状态已变化/);
    await sample.click(/^导航测试设备/);
    await sample.setVisible(false);
    await sample.setVisible(true);
    assert.doesNotMatch(sample.element.textContent ?? '', /使用 导航测试设备/);
    await sample.click(/^导航测试设备/);
    sample.replaceGeneration();
    await sample.click('使用 导航测试设备');
    assert.deepEqual(sample.selections, []);
    assert.deepEqual(sample.messages, [{ action: 'publish', level: 'error', title: '未能选择设备，请重新发现后重试' }]);
  } finally { await sample.dispose(); }
});

test('选机页与后挂载的顶栏共用自动发现，切回页面不重复请求，取消后可重试', async () => {
  const waiting = deferred<never>();
  let calls = 0;
  const sample = await fixture(true, true, () => { calls++; return waiting.promise; });
  try {
    assert.equal(sample.button('正在发现设备…').disabled, true);
    const refresh = sample.button('正在发现设备', sample.header);
    assert.equal(refresh.disabled, true);
    assert.equal(sample.button('取消等待设备发现', sample.header).textContent, '取消');
    refresh.click();
    assert.match(sample.element.textContent ?? '', /正在读取设备插件列表/);
    assert.equal(calls, 1, '转动中的刷新图标不能取消或重新提交本次扫描');
    await sample.setVisible(false);
    await sample.setVisible(true);
    assert.equal(calls, 1);
    await sample.click('取消等待设备发现', sample.header);
    assert.equal(sample.button('重新发现').disabled, false);
    assert.match(sample.element.textContent ?? '', /已取消等待，可重新发现设备/);
    assert.deepEqual(sample.messages, []);
    await sample.click('重新发现');
    assert.equal(calls, 2);
    await sample.click('取消等待设备发现', sample.header);
  } finally { await sample.dispose(); }
});

test('Studio 顶栏重新发现失败只反馈一次，加号仅打开连接表单', async () => {
  let discoveries = 0;
  const sample = await fixture(true, false, async () => { discoveries++; throw new Error('提供者暂不可用'); });
  try {
    await sample.click('重新发现设备', sample.header);
    assert.equal(discoveries, 1);
    assert.deepEqual(sample.messages, [{ action: 'publish', level: 'error', title: '提供者暂不可用' }]);
    await sample.click('连接设备', sample.header);
    assert.equal(sample.element.querySelector('dialog[open] h2')?.textContent, '连接与断开设备');
    assert.equal(discoveries, 1);
    assert.deepEqual(sample.selections, []);
  } finally { await sample.dispose(); }
});

test('Studio 顶栏切换只预选在线设备，取消归焦和隐藏清除候选，确认前不改画面', async () => {
  const sample = await fixture(true);
  try {
    const { element, button, header, click, selections, messages, ui } = sample;
    const screen = element.querySelector('[aria-label="画面子视图"]'); assert.ok(screen);
    const trigger = button('切换设备', header);
    await click('切换设备', header);
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(button(/^离线设备/).disabled, true);
    await sample.key('ArrowDown');
    assert.equal(element.ownerDocument.activeElement, button(/^备用设备/));
    await click(/^备用设备/);
    assert.equal(element.ownerDocument.activeElement, button('取消'));
    assert.ok(button(/^备用设备/).classList.contains('bg-studio-selected'));
    assert.ok(button('切换到 备用设备').classList.contains('bg-studio-lime'));
    assert.equal(element.querySelector('button[aria-label^="导航测试设备，"]'), null);
    const identity = element.querySelector('summary[aria-label="目标设备完整名称与标识"]');
    assert.ok(identity);
    assert.match(identity.textContent ?? '', /directory_provider · device-2/);
    const ownIdentity = element.querySelector('summary[aria-label="当前设备完整名称与标识"]');
    assert.match(ownIdentity?.textContent ?? '', /directory_provider · device-1/);
    assert.equal(ownIdentity?.closest('[class*="@max-[840px]/device:hidden"]'), null);
    const injected = element.ownerDocument.createElement('input'); header.append(injected);
    injected.focus();
    await sample.key('Escape');
    assert.equal(element.ownerDocument.activeElement, injected);
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    button('取消').focus();
    assert.equal(ui.snapshot().instances.find((item) => item.instanceId === sample.screenId())?.visible, true);
    assert.equal(element.querySelector('[aria-label="画面子视图"]'), screen);
    assert.equal(element.querySelector('aside h2')?.textContent, '导航测试设备');
    await sample.key('Escape');
    assert.equal(element.ownerDocument.activeElement, trigger);
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(element.textContent?.includes('切换到 备用设备'), false);
    await click('切换设备', header); await click(/^备用设备/);
    await sample.setVisible(false);
    assert.ok(header.querySelector('[aria-label="选择当前设备"]'));
    await sample.setVisible(true);
    assert.equal(button('切换设备', header).getAttribute('aria-expanded'), 'false');
    await click('切换设备'); await click(/^备用设备/);
    assert.deepEqual(selections, []); assert.deepEqual(messages, []);
    await click('切换到 备用设备');
    assert.deepEqual(selections, [{ ...reference, localId: 'device-2' }]);
    assert.deepEqual(messages, [{ action: 'publish', level: 'success', title: '已切换设备' }]);
    assert.doesNotMatch(element.textContent ?? '', /已切换设备/);
  } finally { await sample.dispose(); }
});

test('Studio 候选设备失效时只更新选择区，不抢回其他插件的输入焦点', async () => {
  const sample = await fixture(true);
  try {
    await sample.click('切换设备'); await sample.click(/^备用设备/);
    const document = sample.element.ownerDocument;
    const field = document.createElement('input');
    sample.header.append(field);
    field.focus();
    await sample.disconnectOther();
    assert.equal(document.activeElement, field);
    assert.match(sample.element.textContent ?? '', /设备状态已变化/);
    assert.doesNotMatch(sample.element.textContent ?? '', /切换到 备用设备/);
    assert.deepEqual(sample.selections, []);
    assert.deepEqual(sample.messages, []);
  } finally { await sample.dispose(); }
});

test('Studio 本地搜索不读取目录，筛选清空候选且清除选择需二次确认', async () => {
  const sample = await fixture(true);
  try {
    await sample.click('切换设备');
    await sample.click(/^备用设备/);
    await sample.query('device-3', '筛选切换设备');
    assert.equal(sample.element.querySelectorAll('section[aria-label="切换设备"] button[aria-current]').length, 1);
    assert.equal(sample.button(/^离线设备/).disabled, true);
    assert.doesNotMatch(sample.element.textContent ?? '', /切换到 备用设备/);
    await sample.click('清除选择');
    assert.deepEqual(sample.selections, []);
    await sample.click('取消');
    assert.deepEqual(sample.selections, []);
    await sample.click('切换设备');
    await sample.click('清除选择');
    await sample.click('确认清除');
    assert.deepEqual(sample.selections, [null]);
    assert.deepEqual(sample.messages, [{ action: 'publish', level: 'success', title: '已清除设备选择' }]);
  } finally { await sample.dispose(); }
});

test('Studio 确认时重新核对设备代次，选择失败只发一次全局消息，不切换或重复派发', async () => {
  const sample = await fixture(true);
  try {
    await sample.click('切换设备'); await sample.click(/^备用设备/);
    sample.fail();
    await sample.click('切换到 备用设备');
    assert.equal(sample.selections.length, 1);
    assert.equal(sample.messages.length, 1);
    assert.doesNotMatch(sample.element.textContent ?? '', /设备未切换/);
    await sample.click(/^备用设备/);
    sample.replaceGeneration();
    await sample.click('切换到 备用设备');
    assert.equal(sample.selections.length, 1);
    assert.equal(sample.messages.length, 2);
    assert.equal(sample.element.querySelector('aside h2')?.textContent, '导航测试设备');
    await sample.click('取消');
    assert.equal(sample.element.ownerDocument.activeElement, sample.button('切换设备'));
  } finally { await sample.dispose(); }
});

for (const initial of [true, false]) {
  test(`Studio ${initial ? '初选' : '切换'}只保留一个选机界面，可直接重新发现`, async () => {
    let discoveries = 0;
    const sample = await fixture(true, initial, async () => { discoveries++; throw new Error('发现失败'); });
    try {
      const { element, header, click } = sample;
      const trigger = initial ? '选择设备' : '切换设备';
      assert.equal(discoveries, initial ? 1 : 0, '只在初选页自动发现');
      assert.deepEqual(sample.messages, [], '自动发现不弹出通知');
      assert.doesNotMatch(element.textContent ?? '', /设备目录/);
      await click(trigger, header);
      await click('重新发现');
      assert.equal(discoveries, initial ? 2 : 1);
      assert.equal(element.querySelectorAll('section[aria-hidden="false"] input[type="search"]').length, 1);
      assert.equal(element.querySelector('[aria-label*="设备目录"], section[aria-label="选择设备"]'), null);
      assert.equal(header.querySelector('[aria-label="选择当前设备"]'), null);
      assert.deepEqual(sample.messages, [{ action: 'publish', level: 'error', title: '发现失败' }]);
      assert.deepEqual(sample.selections, []);
    } finally { await sample.dispose(); }
  });
}

test('切换面板可直接连接设备，关闭弹层后仍显示当前画面', async () => {
  const f = await fixture(true);
  try {
    const screen = f.element.querySelector('[aria-label="画面子视图"]'); assert.ok(screen);
    await f.click('切换设备');
    await f.click('＋ 连接设备');
    const dialog = f.element.querySelector<HTMLDialogElement>('dialog[open]'); assert.ok(dialog);
    assert.equal(dialog.querySelector('h2')?.textContent, '连接与断开设备');
    await f.click('关闭连接与断开设备', dialog);
    assert.equal(f.element.querySelector('dialog[open]'), null);
    assert.equal(f.element.querySelector('[aria-label="画面子视图"]'), screen);
    assert.equal(f.ui.snapshot().instances.find((entry) => entry.instanceId === f.screenId())?.visible, true);
  } finally { await f.dispose(); }
});

test('目标换代时忽略旧版目录的打开状态', async () => {
  const f = await fixture();
  try {
    f.states.set(`deviceforge_devices.directory-ui.${DEVICE_DIRECTORY_INSTANCE_ID}`,
      { open: true, query: '导航测试', source: '测试平台' });
    await f.nextTarget();
    assert.equal(f.ui.snapshot().instances.some((entry) => entry.instanceId === DEVICE_DIRECTORY_INSTANCE_ID), false);
    assert.equal(f.element.querySelector('section[aria-label="选择设备"]'), null);
    assert.equal(f.ui.snapshot().instances.find((entry) => entry.instanceId === f.screenId())?.visible, true);
  } finally { await f.dispose(); }
});

test('工作台订阅前已隐藏时关闭旧弹层，恢复不重开', async () => {
  const f = await fixture(true);
  try {
    await f.click('连接设备', f.header);
    assert.ok(f.element.querySelector('dialog[open]'));
    await f.hideBeforeSubscription();
    assert.ok(f.element.querySelector('dialog[open]') === null, '订阅前遗漏隐藏通知也必须关闭旧连接弹层');
    assert.equal(f.ui.snapshot().instances.find((entry) => entry.instanceId === f.screenId())?.visible, false);
    await f.setVisible(true);
    assert.ok(f.element.querySelector('dialog[open]') === null, '重新显示不自动打开旧连接弹层');
    assert.equal(f.ui.snapshot().instances.find((entry) => entry.instanceId === f.screenId())?.visible, true);
    assert.deepEqual(f.requests, [], '恢复不得自动发现、连接、选择或执行设备动作');
  } finally { await f.dispose(); }
});
