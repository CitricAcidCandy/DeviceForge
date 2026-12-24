import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import ts from 'typescript';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

const browser = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/', pretendToBeVisual: true,
});
const globals: Readonly<Record<string, unknown>> = {
  window: browser.window, document: browser.window.document, navigator: browser.window.navigator,
  Element: browser.window.Element, HTMLElement: browser.window.HTMLElement, Node: browser.window.Node,
  HTMLButtonElement: browser.window.HTMLButtonElement, HTMLSelectElement: browser.window.HTMLSelectElement,
  HTMLInputElement: browser.window.HTMLInputElement, Event: browser.window.Event,
  MouseEvent: browser.window.MouseEvent, KeyboardEvent: browser.window.KeyboardEvent,
  File: browser.window.File, getComputedStyle: browser.window.getComputedStyle.bind(browser.window),
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const loader = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@deviceforge/devices/model') {
      return { shortCircuit: true, url: new URL('../plugins/devices/src/contracts.ts', import.meta.url).href };
    }
    if (specifier.startsWith('@deviceforge/business-kit/')) {
      const sub = specifier.slice('@deviceforge/business-kit/'.length);
      for (const rel of [
        `../plugins/business-kit/src/${sub}.ts`,
        `../plugins/business-kit/src/${sub}.tsx`,
        `../plugins/business-kit/src/${sub}/index.ts`,
        `../plugins/business-kit/src/${sub}/index.tsx`,
        `../plugins/business-kit/dist/${sub}.js`,
        `../plugins/business-kit/dist/${sub}/index.js`,
      ]) {
        const candidate = new URL(rel, import.meta.url);
        if (existsSync(candidate)) return { shortCircuit: true, url: candidate.href };
      }
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.endsWith('.css')) return { shortCircuit: true, format: 'module', source: '' };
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

const { installPublicUi } = await import('../src/app/public-ui.ts');
const releasePublicUi = installPublicUi();
const {
  AppLauncher,
  DEFAULT_INSTALL_TIMEOUT_MINUTES,
  INSTALL_TIMEOUT_OPTIONS,
  INSTALL_TIMEOUT_STORAGE_KEY,
  readInstallTimeoutMinutes,
} = await import('../plugins/device-views/src/pages/devices/screen/AppLauncher.tsx');

after(() => {
  releasePublicUi();
  loader.deregister();
  browser.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete (globalThis as Record<string, unknown>)[key];
  }
});

async function flush() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

test('安装超时限制默认 10 分钟，非法值回落默认值并支持持久化', () => {
  window.localStorage.clear();
  assert.equal(DEFAULT_INSTALL_TIMEOUT_MINUTES, 10);
  assert.equal(readInstallTimeoutMinutes(), 10);
  window.localStorage.setItem(INSTALL_TIMEOUT_STORAGE_KEY, '30');
  assert.equal(readInstallTimeoutMinutes(), 30);
  for (const bad of ['0', '-5', '999', 'abc', '']) {
    window.localStorage.setItem(INSTALL_TIMEOUT_STORAGE_KEY, bad);
    assert.equal(readInstallTimeoutMinutes(), 10);
  }
  assert.ok((INSTALL_TIMEOUT_OPTIONS as readonly number[]).includes(10));
});

test('应用抽屉开放安装超时限制设置，超时后中止安装并请求取消后端任务', async () => {
  window.localStorage.clear();
  const host = document.createElement('div');
  const trigger = document.createElement('button');
  document.body.append(host, trigger);
  const root = createRoot(host);
  const cancelledJobs: string[] = [];
  let capturedTimeoutMs: number | null = null;
  let capturedTimerCb: (() => void) | null = null;
  const origSetTimeout = window.setTimeout.bind(window);
  const origClearTimeout = window.clearTimeout.bind(window);
  window.setTimeout = ((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
    if (typeof fn === 'function' && typeof delay === 'number' && delay >= 60_000) {
      capturedTimeoutMs = delay;
      capturedTimerCb = fn as () => void;
      return 987654;
    }
    return origSetTimeout(fn, delay, ...args);
  }) as typeof window.setTimeout;
  window.clearTimeout = ((id?: number) => {
    if (id === 987654) { capturedTimerCb = null; return; }
    return origClearTimeout(id);
  }) as typeof window.clearTimeout;

  const emptyGate = { capability: null, fields: null, reason: null } as const;
  const services = {
    context: {
      signal: new AbortController().signal,
      cancelJob: async (id: string) => { cancelledJobs.push(id); return { data: null, logId: null }; },
    },
    devices: { snapshot: () => ({ providers: [], directories: [], selection: null, selected: null }), subscribe: () => () => {} },
    operations: { snapshot: () => ({ pending: false, result: { data: [] }, error: null }), subscribe: () => () => {} },
    artifacts: {},
    installer: {
      formats: 'APK · APKS · AAB',
      accept: '.apk,.apks,.aab',
      mimeTypes: ['application/vnd.android.package-archive'],
      accepts: () => true,
      install: (_target: unknown, _file: File, signal: AbortSignal) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(Object.assign(new Error('任务等待已取消'), { job: { id: 'job-install-timeout-1' } }));
        }, { once: true });
      }),
    },
  };

  try {
    await act(async () => {
      root.render(createElement(AppLauncher, {
        open: true,
        progressTarget: null,
        services: services as never,
        target: { providerId: 'android-device', generation: 'g1', localId: 'emulator-5554' },
        listing: emptyGate as never,
        screen: null,
        frame: null,
        landscape: false,
        recents: emptyGate as never,
        catalogPending: false,
        refreshCatalog: () => {},
        actions: {
          'app.start': emptyGate, 'app.stop': emptyGate, 'app.detail': emptyGate,
          'app.reset': emptyGate, 'app.uninstall': emptyGate,
        } as never,
        trigger: { current: trigger },
        close: () => {},
        show: () => {},
        sampleOnLaunch: undefined,
      }));
    });
    await flush();
    // 即使没有自动采样与项目页签，只要支持安装就必须显示“应用设置”入口。
    const settingsBtn = host.querySelector<HTMLButtonElement>('button[aria-label="应用设置"]');
    assert.ok(settingsBtn, '应用抽屉应显示应用设置按钮');
    await act(async () => { settingsBtn!.click(); });
    await flush();
    const select = host.querySelector<HTMLSelectElement>('select[aria-label="安装超时限制"]');
    assert.ok(select, '应用设置中应展示安装超时限制下拉框');
    assert.equal(select!.value, '10');
    // 修改为 20 分钟并持久化。
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(select!, '20');
      select!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    assert.equal(window.localStorage.getItem(INSTALL_TIMEOUT_STORAGE_KEY), '20');
    // 返回列表并触发安装，确认超时时长为 20 分钟且到期后取消后端任务并提示超时。
    await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="返回应用列表"]')!.click(); });
    await flush();
    const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const apk = new File([new Uint8Array(1024)], 'demo.apk', { type: 'application/vnd.android.package-archive' });
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [apk] });
    await act(async () => { fileInput.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush();
    assert.equal(capturedTimeoutMs, 20 * 60_000);
    assert.ok(capturedTimerCb, '应注册安装超时计时器');
    await act(async () => { capturedTimerCb!(); });
    await flush();
    assert.deepEqual(cancelledJobs, ['job-install-timeout-1']);
    const alert = host.querySelector('[role="alert"]');
    assert.ok(alert && alert.textContent?.includes('安装超时（已超过 20 分钟限制）'));
  } finally {
    window.setTimeout = origSetTimeout;
    window.clearTimeout = origClearTimeout;
    await act(async () => { root.unmount(); });
    host.remove();
    trigger.remove();
  }
});
