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
import { directory } from './device-fixtures.ts';
import { requestUrl, signal, success } from './fixtures.ts';
import type { WebRtcMirroringSnapshot } from '../src/features/mirroring-streaming/index.ts';

const browser = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/', pretendToBeVisual: true,
});
const globals: Readonly<Record<string, unknown>> = {
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  PointerEvent: browser.window.PointerEvent,
  RTCPeerConnection: class {},
  window: browser.window, document: browser.window.document, navigator: browser.window.navigator,
  Element: browser.window.Element, HTMLElement: browser.window.HTMLElement, Node: browser.window.Node,
  NodeFilter: browser.window.NodeFilter,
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
Object.defineProperty(browser.window.HTMLMediaElement.prototype, 'play', { configurable: true, value: async () => {} });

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
const { DeviceScreen } = await import('../src/pages/devices/screen/index.tsx');

const target = { providerId: 'android', generation: 'g1', localId: 'SM_G991U' };

async function setup() {
  const base = directory(target.providerId, target.generation, [target.localId]);
  const observed = [{
    ...base,
    provider: {
      ...base.provider,
      definition: {
        ...base.provider.definition,
        capabilities: [
          ...base.provider.definition.capabilities,
          { id: 'android', version: 1, operation: 'plugin.android-device.info', scope: 'device' as const, access: 'read' as const },
        ],
      },
    },
  }];
  const baseServices = createProductServices({
    baseUrl: 'http://localhost:7031',
    panelTarget: () => null,
    transport: async (input) => {
      const path = requestUrl(input).pathname;
      if (path === '/api/v2/device-providers') return success(observed.map((item) => item.provider));
      if (path === '/api/v2/devices') return success(observed);
      if (path === '/api/v2/session-definitions') {
        return success({
          revision: 1,
          sessions: [{
            id: 'plugin.mirroring.open_webrtc',
            plugin_id: 'mirroring',
            title: 'WebRTC 投屏',
            input_schema: { type: 'object' },
            execution: { api_version: 1, total_timeout_ms: 3600000, source: 'declared' },
          }],
        });
      }
      if (path === '/api/v2/plugins/mirroring/recovery') {
        return success({
          id: 'mirroring', generation: 'm1', supported: true,
          cleanup_failed: false, recovering: false, last_report: null,
        });
      }
      throw new Error(`未预期请求：${path}`);
    },
  });

  await baseServices.runtime.devices.refreshProviders(signal());
  await baseServices.runtime.devices.refreshDirectories(signal());
  baseServices.runtime.devices.select(target);

  const audioTrack = { enabled: false };
  const mockStream = { getAudioTracks: () => [audioTrack] } as unknown as MediaStream;
  const listeners = new Set<(value: WebRtcMirroringSnapshot) => void>();
  const calls: { kind: 'open' | 'release'; input?: Record<string, unknown> }[] = [];
  let webState: WebRtcMirroringSnapshot = {
    ...baseServices.webRtcMirroring.snapshot(),
    definitions: {
      revision: 1,
      sessions: [{
        id: 'plugin.mirroring.open_webrtc',
        title: 'WebRTC 投屏',
        input_schema: { type: 'object' },
        execution: { api_version: 1, total_timeout_ms: 3600000, source: 'declared' },
      }],
    },
    session: null,
    status: null,
    inputState: 'unknown',
    controlReady: false,
    opening: false,
    stream: null,
    epoch: 1,
    clipboard: null,
    ownership: null,
    errors: {},
  };
  const notify = () => { for (const listener of listeners) listener(webState); };

  const webRtcMock = {
    ...baseServices.webRtcMirroring,
    snapshot: () => webState,
    subscribe: (listener: (value: WebRtcMirroringSnapshot) => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    refreshDefinitions: async () => webState.definitions!,
    open: async (input: Record<string, unknown>) => {
      calls.push({ kind: 'open', input });
      webState = {
        ...webState,
        session: { id: `sess-${calls.length}`, plugin_id: 'mirroring', operation: 'open_webrtc', status: 'running' } as unknown as WebRtcMirroringSnapshot['session'],
        status: 'streaming',
        inputState: 'writable',
        controlReady: Boolean(input.control),
        opening: false,
        stream: mockStream,
        epoch: 1,
        clipboard: { text: '设备复制内容', sequence: 1 },
        ownership: {
          revision: 1,
          clientId: 'c1',
          ownerId: input.control ? 'c1' : null,
          isMaster: true,
          canControl: Boolean(input.control),
          hasControl: Boolean(input.control),
          controlRevision: 1,
          transitioning: false,
          blocked: false,
          requests: [],
        },
      };
      notify();
      return webState;
    },
    release: async () => {
      calls.push({ kind: 'release' });
      webState = {
        ...webState,
        session: null,
        status: null,
        inputState: 'unknown',
        controlReady: false,
        stream: null,
        ownership: null,
      };
      notify();
    },
  };

  const services = {
    ...baseServices,
    webRtcMirroring: webRtcMock as unknown as typeof baseServices.webRtcMirroring,
  };

  const container = browser.window.document.createElement('div');
  browser.window.document.body.append(container);
  const root = createRoot(container);
  let panelOpen = false;
  const studio = {
    actionTarget: null,
    get panelOpen() { return panelOpen; },
    setPanelOpen(next: boolean) { panelOpen = next; },
  };
  await act(async () => {
    root.render(createElement(DeviceScreen, { services, active: true, studio }));
  });
  return {
    container,
    calls,
    audioTrack,
    async cleanup() {
      await act(async () => { root.unmount(); });
      container.remove();
    },
  };
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(browser.window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new browser.window.Event('input', { bubbles: true }));
  input.dispatchEvent(new browser.window.Event('change', { bubbles: true }));
}

test('舞台投屏参数支持浮层动态热重载与即时静音，快捷栏仅在投屏成功后展示于状态胶囊下方', async () => {
  const { container, calls, audioTrack, cleanup } = await setup();
  const flush = async () => {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  };
  try {
    assert.equal(container.querySelector('[aria-label="显示投屏背景"]'), null);
    assert.equal(container.querySelector('[aria-label="投屏快捷控制"]'), null);
    assert.equal(container.querySelector('button[aria-label="投屏设置"]'), null);

    const paramsButton = container.querySelector<HTMLButtonElement>('button[aria-label="投屏参数"]');
    assert.ok(paramsButton);
    await act(async () => { paramsButton.click(); });
    const popover = container.querySelector('[role="dialog"][aria-label="投屏参数面板"]');
    assert.ok(popover);
    assert.equal(popover.querySelector('#media-control'), null);

    // 展开高级设置并开启设备声音，再开始投屏
    const advButton = [...popover.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('高级设置'));
    assert.ok(advButton);
    await act(async () => { advButton.click(); });
    const audioSwitch = popover.querySelector<HTMLButtonElement>('button[role="switch"][id$="-audio"]');
    assert.ok(audioSwitch);
    await act(async () => { audioSwitch.click(); });

    const startButton = [...popover.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === '开始投屏');
    assert.ok(startButton);
    await act(async () => { startButton.click(); });
    await flush();

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.kind, 'open');
    assert.equal(calls[0]?.input?.control, true);
    assert.equal(calls[0]?.input?.audio, true);

    // 投屏成功后，左上角状态胶囊默认折叠；点击展开后显示快捷控制
    assert.equal(container.querySelector('[aria-label="投屏快捷控制"]'), null);
    const statusButton = [...container.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('投屏中'));
    assert.ok(statusButton);
    assert.equal(statusButton.getAttribute('aria-expanded'), 'false');
    await act(async () => { statusButton.click(); });
    assert.equal(statusButton.getAttribute('aria-expanded'), 'true');
    const quickBar = container.querySelector('[aria-label="投屏快捷控制"]');
    assert.ok(quickBar);
    assert.ok(quickBar.textContent?.includes('分享直播'), '快捷栏缺少 分享直播');
    assert.ok(quickBar.querySelector('button[aria-label="控制权限"]')?.textContent?.includes('释放控制权'), '默认应为控制中状态');
    assert.ok(quickBar.textContent?.includes('同步剪贴板'), '快捷栏缺少 同步剪贴板');

    // 开启音频后实时关闭设备声音，不触发重连提示，立即静音 video 与音轨
    const video = container.querySelector<HTMLVideoElement>('video');
    assert.ok(video);
    assert.equal(video.muted, false);
    assert.equal(audioTrack.enabled, true);
    await act(async () => { audioSwitch.click(); });
    await flush();
    assert.equal(video.muted, true);
    assert.equal(audioTrack.enabled, false);
    assert.equal(popover.textContent?.includes('应用并刷新画面'), false);

    // 修改分辨率上限时出现“应用并刷新画面”，点击自动释放并用新参数重开
    const sizeInput = [...popover.querySelectorAll<HTMLInputElement>('input[type="number"]')].find((el) => el.max === '4096');
    assert.ok(sizeInput);
    await act(async () => { setInputValue(sizeInput, '1080'); });
    const applyButton = [...popover.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === '应用并刷新画面');
    assert.ok(applyButton);
    await act(async () => { applyButton.click(); });
    await flush();

    assert.equal(calls.length, 3);
    assert.equal(calls[1]?.kind, 'release');
    assert.equal(calls[2]?.kind, 'open');
    assert.equal(calls[2]?.input?.max_size, 1080);
    assert.equal(calls[2]?.input?.control, true);

    // 点击同步剪贴板弹出快捷卡片并互斥切换控制权限卡片（重连后重新展开）
    const reopenedStatus = [...container.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('投屏中'));
    assert.ok(reopenedStatus);
    assert.equal(reopenedStatus.getAttribute('aria-expanded'), 'false');
    await act(async () => { reopenedStatus.click(); });
    const currentQuickBar = container.querySelector('[aria-label="投屏快捷控制"]');
    assert.ok(currentQuickBar);
    const clipBtn = [...currentQuickBar.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('同步剪贴板'));
    const ownBtn = currentQuickBar.querySelector<HTMLButtonElement>('button[aria-label="控制权限"]');
    assert.ok(clipBtn && ownBtn);
    await act(async () => { clipBtn.click(); });
    assert.ok(container.querySelector('[role="dialog"][aria-label="同步剪贴板面板"]'));
    await act(async () => { ownBtn.click(); });
    assert.equal(container.querySelector('[role="dialog"][aria-label="同步剪贴板面板"]'), null);
    assert.ok(container.querySelector('[role="dialog"][aria-label="控制权限面板"]'));
    await act(async () => { reopenedStatus.click(); });
    assert.equal(container.querySelector('[aria-label="投屏快捷控制"]'), null);
    await act(async () => { reopenedStatus.click(); });
    const shareBar = container.querySelector('[aria-label="投屏快捷控制"]');
    assert.ok(shareBar);
    const share = [...shareBar.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('分享直播'));
    assert.ok(share);
    await act(async () => { share.click(); });
    const checkbox = browser.window.document.querySelector<HTMLInputElement>('.share-control-choice input');
    assert.ok(checkbox?.checked, '新分享默认允许申请接管');
    await act(async () => { checkbox.click(); });
    assert.equal(checkbox.checked, false);
  } finally {
    await cleanup();
  }
});

after(() => {
  loader.deregister();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});
