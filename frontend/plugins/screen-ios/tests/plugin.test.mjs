import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { act } from 'react';
import { registerCompositionStartupImports } from '../../../tests/composition-startup-imports.ts';

const browser = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true, url: 'http://localhost/' });
const { window } = browser;
Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  getComputedStyle: window.getComputedStyle.bind(window), requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window) });
for (const key of ['Node', 'DocumentFragment', 'HTMLElement', 'HTMLInputElement', 'Element', 'MutationObserver',
  'HTMLFormElement', 'HTMLButtonElement', 'HTMLCanvasElement', 'HTMLVideoElement', 'CustomEvent', 'PointerEvent']) globalThis[key] = window[key];
const hooks = registerCompositionStartupImports();
await import('react-dom/client');
const { installPublicUi } = await import('../../../src/app/public-ui.ts');
const uninstallUi = installPublicUi();
after(async () => { await uninstallUi(); hooks.dispose(); window.close(); });
const { default: ios } = await import('../src/index.ts');
const { default: screen } = await import('@deviceforge/device-views');
const { DEVICE_SCREEN_ACTIONS, DEVICE_SCREEN_SOURCES, DEVICE_SCREEN_VIEW, deviceTarget } = await import('@deviceforge/devices/model');
const { createPointRegistry } = await import('../../../src/plugins/points/registry.ts');
const manifest = JSON.parse(readFileSync(new URL('../../../../backend/plugins/ios-device/manifest.json', import.meta.url), 'utf8'));
const operation = name => 'plugin.' + manifest.id + '.' + name;
const reference = { providerId: manifest.id, generation: 'g1', localId: 'same-id' };
const id = 'com.example.3d-game';
const ok = data => ({ data, logId: null });

function fixture() {
  const registry = createPointRegistry(), lifetime = new AbortController();
  const signal = lifetime.signal;
  const access = pluginId => registry.access({ pluginId, generation: 1, signal, track: release => release });
  const points = access('deviceforge_devices');
  for (const point of [DEVICE_SCREEN_SOURCES, DEVICE_SCREEN_ACTIONS]) points.define({ ...point, title: point.id, modes: ['append'] });
  const slot = document.createElement('div');
  const instanceId = 'deviceforge_devices.main';
  points.contribute({ id: 'deviceforge_devices.controls', point: DEVICE_SCREEN_ACTIONS, data: instanceId, payload: () => slot });
  const provider = { id: manifest.id, generation: reference.generation, definition: { ...manifest.devices,
    capabilities: manifest.devices.capabilities.map(c => ({ ...c, operation: operation(c.operation) })) } };
  const selected = { reference, state: 'online', capabilities: manifest.devices.capabilities.map(c => ({ ...c, available: true })) };
  const snapshot = { selection: reference, selected, providers: [provider] };
  const actions = [], samples = [], releases = [], listeners = new Set(), views = [];
  const artifact = { id: 'shot', filename: 'screenshot.png', media_type: 'image/png', size: 3,
    sha256: createHash('sha256').update('png').digest('hex'), created_at: 1 };
  const context = pluginId => ({ signal, onDispose(fn) { releases.push(fn); return fn; },
    ui: { register: entry => views.push(...entry.views), catalog: () => ({ pages: [] }) },
    extensions: { points: access(pluginId), subscribeEvent: () => () => {},
      callService: async (...args) => { samples.push(args.slice(0, 3)); } },
    listOperations: async () => ok(manifest.operations.map(item => ({ ...item, id: operation(item.name) }))),
    subscribeOperations: () => () => {},
    artifacts: { download: async () => ok(new Blob(['png'], { type: artifact.media_type })) },
    devices: { snapshot: () => snapshot, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      async invoke(request) {
        actions.push(request);
        const result = request.capability === 'packages' ? { output: id, identifier_format: 'bundle-id', applications: [{ identifier: id, label: '示例游戏' }] }
          : request.capability === 'app.detail' ? { versionName: '2.0', versionCode: '100' } : request.capability === 'app.start' ? { started: true } : null;
        return ok({ id: 'test', operation: operation(request.capability), status: 'succeeded',
          result: { result, artifacts: request.capability === 'screenshot' ? [artifact] : [] } });
      } },
  });
  const adapter = context('deviceforge_screen_ios'), viewer = context(DEVICE_SCREEN_VIEW.pluginId);
  return { actions, samples, views, slot, adapter, viewer, selected, provider, artifact, listeners,
    instance: { signal, snapshot: () => ({ instanceId, generation: 1, target: deviceTarget(reference), visible: true }),
      subscribeVisibility: () => () => {} },
    source: () => points.list(DEVICE_SCREEN_SOURCES).find(item => item.state === 'active')?.payload,
    sync: () => { for (const listener of [...listeners]) listener(snapshot); },
    async cleanup() { for (const release of releases.reverse()) await release(); lifetime.abort(); registry.dispose(); },
  };
}
const enable = f => ios({ id: 'deviceforge_screen_ios', version: '0.1.0', apiVersion: 2 }).activate(f.adapter);

test('iOS 只提供截图，失效代次、能力撤销与停用后旧来源不能重放', async () => {
  const f = fixture();
  try {
    await enable(f);
    const frames = f.source();
    assert.deepEqual(Object.keys(frames), ['capture']);
    assert.equal((await frames.capture(f.adapter.signal)).type, 'image/png');
    f.artifact.media_type = 'image/jpeg';
    await assert.rejects(frames.capture(f.adapter.signal), /PNG/);
    f.selected.capabilities.find(c => c.id === 'screenshot').available = false;
    f.sync();
    assert.equal(f.source(), undefined);
    f.selected.capabilities.find(c => c.id === 'screenshot').available = true;
    f.sync();
    await assert.rejects(frames.capture(f.adapter.signal));
    f.provider.generation = 'g2'; f.sync();
    assert.equal(f.source(), undefined);
    assert.equal(f.actions.length, 2);
  } finally { await f.cleanup(); }
  assert.equal(f.listeners.size, 0);
});

test('共享画布显示预览、应用详情与启动采样，只发送 iOS 声明的字段', async () => {
  const f = fixture(), root = document.getElementById('root');
  const click = async label => {
    const button = [...root.querySelectorAll('button'), ...f.slot.querySelectorAll('button')]
      .find(item => item.textContent === label || item.getAttribute('aria-label') === label);
    assert.ok(button, label + ' ' + root.textContent.slice(-110));
    await act(async () => { button.click(); await new Promise(window.requestAnimationFrame); });
  };
  window.localStorage.setItem('deviceforge.studio.sampleOnLaunch', 'on');
  let release;
  try {
    await enable(f);
    await screen({ id: DEVICE_SCREEN_VIEW.pluginId, version: '0.1.2', apiVersion: 2 }).activate(f.viewer);
    await act(async () => { release = await f.views.find(v => v.id === DEVICE_SCREEN_VIEW.viewId).mount(root, f.viewer, f.instance); });
    assert.doesNotMatch(f.slot.textContent, /开始投屏/);
    assert.equal(root.querySelector('[aria-label="设备导航"]'), null);
    await click('截图');
    assert.ok(root.querySelector('img[alt="设备截图"]'));
    await click('打开设备应用');
    const app = root.querySelector('button[aria-label="启动 示例游戏"]');
    assert.ok(app, root.textContent.slice(-110));
    await act(async () => app.focus());
    assert.equal(root.querySelector('[aria-label="卸载"]'), null);
    await click('详情');
    assert.match(root.textContent, /2.0 · 100/);
    await click('启动 示例游戏');
    assert.deepEqual(f.actions.map(a => [a.capability, a.input]), [
      ['screenshot', {}], ['packages', {}], ['app.detail', { bundle: id }], ['app.start', { bundle: id }],
    ]);
    for (const action of f.actions) assert.deepEqual([action.providerId, action.generation, action.deviceId, action.version],
      [reference.providerId, reference.generation, reference.localId, 1]);
    const sample = f.samples.find(([service]) => service === 'deviceforge_performance.api');
    assert.deepEqual(sample?.[2].input.target, { device: { provider_id: reference.providerId, generation: 'g1', local_id: 'same-id' }, application_id: id });
  } finally { await act(async () => { await release?.(); await f.cleanup(); }); }
  assert.equal(f.listeners.size, 0);
});
