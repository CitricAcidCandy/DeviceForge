import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import type { WorkspaceViewContext } from '../src/plugin-sdk/index.ts';
import { createFunctionIndex } from '../src/plugins/function-index.ts';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

test('官方插件真实组件只自动发现控件，不收录设备和应用数据', async t => {
  const imports = registerCompositionStartupImports();
  const browser = new JSDOM('<!doctype html><body></body>', {
    url: 'http://127.0.0.1:7031', pretendToBeVisual: true,
  });
  const { window } = browser;
  window.HTMLElement.prototype.scrollIntoView = () => {};
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window, document: window.document, navigator: window.navigator,
    ...Object.fromEntries(['HTMLElement', 'Element', 'Node', 'NodeFilter', 'HTMLSelectElement',
      'DocumentFragment', 'HTMLInputElement', 'HTMLFormElement', 'HTMLButtonElement', 'CustomEvent',
      'MutationObserver', 'SVGElement'].map(name => [name, Reflect.get(window, name)])),
    getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  t.after(() => {
    window.close();
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    imports.dispose();
  });
  const { installPublicUi } = await import('../src/app/public-ui.ts');
  const release = installPublicUi();
  const { createRoot } = await import('react-dom/client');
  const { fixture, deviceState, reference, completed } = await import('./device-apps-plugin-fixtures.ts');
  const { SettingsView } = await import('../plugins/settings/src/view.tsx');
  const { createSettingsServices } = await import('../plugins/settings/src/services.ts');
  const { PerformancePage } = await import('../plugins/performance/src/view.tsx');
  const { createPerformanceServices } = await import('../plugins/performance/src/services.ts');
  const { DeviceAppsView } = await import('../plugins/device-apps/src/view.tsx');
  const { createDeviceAppsServices } = await import('../plugins/device-apps/src/services.ts');
  const { DeviceDirectory } = await import('../plugins/devices/src/view.tsx');
  const { createDeviceDirectory } = await import('../plugins/devices/src/directory.ts');

  try {
    for (const name of ['settings', 'performance', 'device-apps', 'devices']) {
      await t.test(name, async sub => {
        const base = fixture();
        const { context } = base;
        const state = deviceState();
        const selected = { ...state.selected!, model: '青柠测试机' };
        base.change({ ...state, selected, directories: [{ provider: state.providers[0]!,
          observedAt: 1000, discoveryJobId: 'private-discovery', devices: [selected] }] });
        const container = window.document.createElement('div');
        const id = 'deviceforge_' + name.replace('-', '_');
        container.dataset.deviceforgePlugin = id;
        window.document.body.append(container);
        const root = createRoot(container);
        let updates = 0;
        const index = createFunctionIndex(() => { updates++; });
        const performance = name === 'performance' ? createPerformanceServices(context) : undefined;
        const instance: WorkspaceViewContext = {
          signal: context.signal, subscribeVisibility: () => () => {},
          snapshot: () => ({
            instanceId: 'apps', workspaceId: 'devices.workspace', pluginId: 'deviceforge_devices',
            provider: { pluginId: id, viewId: id + '.main' }, target: { kind: 'device', reference: { ...reference } },
            visible: true, generation: 1, providerGeneration: 1, state: 'ready', reason: null,
          }),
        };
        try {
          const page = name === 'settings'
            ? createElement(SettingsView, { services: createSettingsServices(context, 'fixture.sections', 'fixture.settings') })
            : performance
              ? createElement(PerformancePage, { services: performance })
              : name === 'device-apps'
                ? createElement(DeviceAppsView, { services: createDeviceAppsServices(context, reference), instance })
                : createElement(DeviceDirectory, { context, model: createDeviceDirectory(context),
                  onClose() {}, onConnect() {} });
          await act(async () => root.render(page));
          index.start(id, 1, context.signal);
          index.observe(container, id, 1, id + '.main', context.signal);
          if (name === 'device-apps') {
            base.setInvoke(async () => {
              const job = completed();
              return { ...job, data: { ...job.data, result: { result: {
                output: 'package:com.example.app\n',
                applications: [{ identifier: 'com.example.app', label: '青柠相册' }],
              }, artifacts: [] } } };
            });
            const read = [...container.querySelectorAll('button')].find(b => b.textContent?.trim() === '读取');
            assert.ok(read);
            const before = updates;
            await act(async () => read.click());
            assert.match(container.textContent ?? '', /com\.example\.app/);
            assert.match(container.textContent ?? '', /青柠相册/);
            for (let i = 0; i < 50 && updates === before; i++) await delay(20);
            assert.ok(updates > before, '读取后应触发索引更新');
          }
          if (name === 'devices') assert.match(container.textContent ?? '', /青柠测试机/);
          const entries = index.entries();
          sub.diagnostic(name + ': ' + entries.length + ' 条自动发现');
          assert.ok(entries.length > 0);
          assert.ok(entries.every(e => e.origin === 'automatic' && e.nodes.size > 0));
          const metadata = entries.map(({ nodes, signal, ...fields }) => fields);
          const dynamic = /青柠测试机|青柠相册|device-a\b|generation-a|private-discovery|com\.example\.app|apps-log/;
          const leaks = metadata.filter(item => dynamic.test(JSON.stringify(item)));
          assert.deepEqual(leaks.map(item => item.title), [], '自动索引不应包含动态值');
          assert.doesNotMatch(JSON.stringify(index.diagnostics(id)), dynamic);
        } finally {
          index.clear();
          await act(async () => root.unmount());
          performance?.dispose();
          container.remove();
          await base.dispose();
        }
      });
    }
  } finally { await release(); }
});
