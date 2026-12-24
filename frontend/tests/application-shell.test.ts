import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';
import type { HostContext } from '../src/plugin-sdk/index.ts';

test('真实默认外壳：跨页定位旧工作区入口，快捷键优先级与动态回退', async t => {
  const { window } = new JSDOM('<main></main>', { url: 'http://localhost/#/first', pretendToBeVisual: true });
  const { document } = window;
  const values = { window, document, self: window, navigator: window.navigator,
    Element: window.Element, HTMLElement: window.HTMLElement, HTMLInputElement: window.HTMLInputElement,
    MutationObserver: window.MutationObserver, Node: window.Node, CustomEvent: window.CustomEvent,
    getComputedStyle: window.getComputedStyle.bind(window), requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window) };
  const parser = registerCompositionStartupImports();
  const previous = new Map(Object.keys(values).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const [name, value] of Object.entries(values))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  t.after(async () => {
    // React 的卸载与地址变更通知可能排入下一次绘制。
    await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()));
    parser.dispose();
    window.close();
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });
  window.HTMLElement.prototype.getClientRects = function () {
    return [this.getBoundingClientRect()] as unknown as DOMRectList;
  };
  const { installPublicUi } = await import('../src/app/public-ui.ts');
  const { createPlatformRuntime } = await import('../src/app/platform-runtime.ts');
  const { default: shell } = await import('../plugins/default-shell/src/index.ts');
  const dispose = installPublicUi();
  const runtime = createPlatformRuntime({ baseUrl: 'http://localhost', panelTarget: () => null, workspaceStorage: null,
    transport: async () => { throw new Error('离线验证'); } });
  const ui = runtime.host.ui!;
  const manager = runtime.webPlugins;
  async function waitFor(check: () => boolean) {
    for (let i = 0; i < 100 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 15));
    assert.ok(check(), document.body.textContent?.slice(0, 240));
  }
  try {
    runtime.bundledPlugins.register({ id: 'deviceforge_shell', trusted: true,
      plugin: shell({ id: 'deviceforge_shell', version: '1', apiVersion: 2 }) });
    await manager.load('deviceforge_shell');
    let consumer!: HostContext;
    manager.register({ id: 'legacy', trusted: true, plugin: {
      id: 'legacy', apiVersion: 2, version: '1', panels: [],
      async activate(ctx) {
        ctx.ui!.register({ pages: ['first', 'second'].map(name => ({
          id: 'legacy.' + name, title: name, route: '/' + name,
          async mount(node) { node.textContent = 'mounted:' + name; return () => {}; },
        })) });
      },
    } });
    await manager.load('legacy');
    const instanceId = 'host.shell.test';
    ui.open({ instanceId, workspaceId: 'host.shell', provider: { pluginId: 'deviceforge_shell',
      viewId: 'deviceforge_shell.root' }, visible: true, transient: true });
    const release = await ui.mount!(instanceId, document.querySelector('main')!, runtime.host.signal);
    await waitFor(() => document.body.textContent!.includes('mounted:first'));
    let calls = 0;
    manager.register({ id: 'consumer', trusted: true, plugin: {
      id: 'consumer', apiVersion: 2, version: '1', panels: [], async activate(ctx) {
        consumer = ctx;
        ctx.shortcuts!.register({ id: 'shortcut', keys: 'Ctrl+K', handler() { calls++; } });
      },
    } });
    await manager.load('consumer');
    const press = () => document.body.dispatchEvent(new window.KeyboardEvent('keydown', {
      bubbles: true, key: 'k', ctrlKey: true, cancelable: true,
    }));
    press();
    assert.equal(calls, 1);
    const result = await consumer.navigation!.reveal({ pluginId: 'legacy', locationId: 'page:legacy.second' });
    assert.equal(result.code, 'revealed');
    await waitFor(() => document.body.textContent!.includes('mounted:second'));
    assert.equal(window.location.hash, '#/second');
    await manager.unload('consumer');
    press();
    assert.equal(calls, 1);
    assert.equal(document.activeElement?.getAttribute('aria-label'), '搜索页面');
    await release();
  } finally { await runtime.dispose(); await dispose(); }
});
