import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import { compile } from 'tailwindcss';
import type { DeviceAccess, DeviceSnapshot, Dispose, HostContext, ProvidedDevice } from '../src/plugin-sdk/index.ts';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

// 首次导入公开UI及Radix之前建立DOM，验证真实表单和所属弹层。
const page = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
  url: 'http://127.0.0.1:7031/#/performance', pretendToBeVisual: true,
});
const document = page.window.document;
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [name, value] of Object.entries({
  window: page.window, document, navigator: page.window.navigator,
  Element: page.window.Element, HTMLElement: page.window.HTMLElement, Document: page.window.Document,
  HTMLInputElement: page.window.HTMLInputElement, HTMLButtonElement: page.window.HTMLButtonElement,
  HTMLFormElement: page.window.HTMLFormElement, HTMLSelectElement: page.window.HTMLSelectElement,
  DocumentFragment: page.window.DocumentFragment, Node: page.window.Node, NodeFilter: page.window.NodeFilter,
  MutationObserver: page.window.MutationObserver, Event: page.window.Event, CustomEvent: page.window.CustomEvent,
  MouseEvent: page.window.MouseEvent, KeyboardEvent: page.window.KeyboardEvent, FocusEvent: page.window.FocusEvent,
  getComputedStyle: page.window.getComputedStyle.bind(page.window),
  requestAnimationFrame: page.window.requestAnimationFrame.bind(page.window),
  cancelAnimationFrame: page.window.cancelAnimationFrame.bind(page.window), IS_REACT_ACT_ENVIRONMENT: true,
})) {
  previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const style = document.createElement('style');
// 载入当前共享表单的真实遗留规则，仅判断144px固定列，不推导浏览器几何。
style.textContent = readFileSync(new URL('../src/components/Form/styles.css', import.meta.url), 'utf8');
document.head.append(style);
const imports = registerCompositionStartupImports();
const { installPublicUi } = await import('../src/app/public-ui.ts');
const { hostUi } = await import('../src/plugin-sdk/index.ts');
const { resolveOwnedPortalRoot } = await import('../src/app/portal-ownership.ts');
const releaseUi = installPublicUi();
const { PerformancePage } = await import('../plugins/performance/src/view.tsx');
const { SampleBoard } = await import('../plugins/performance/src/components/SampleBoard/index.tsx');
const { visibleFrameIndices } = await import('../plugins/performance/src/components/SampleBoard/timeline.ts');
const { createPerformanceServices } = await import('../plugins/performance/src/services.ts');
after(async () => {
  await act(async () => {});
  await new Promise<void>((resolve) => setImmediate(resolve));
  await releaseUi(); imports.dispose(); page.window.close();
  for (const [name, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name);
  }
});

function button(root: ParentNode, text: string) {
  const found = [...root.querySelectorAll<HTMLButtonElement>('button')].find((element) =>
    (element.getAttribute('aria-label') ?? element.textContent?.trim()) === text);
  assert.ok(found, `缺少性能表单操作：${text}`); return found;
}
function control(root: ParentNode, text: string) {
  const label = [...root.querySelectorAll('label')].find((element) => element.textContent?.trim() === text);
  assert.ok(label, `缺少性能表单标签：${text}`);
  const element = document.getElementById(label.htmlFor);
  assert.ok(element && root.contains(element), `标签必须指向本性能实例：${text}`);
  return { label, element };
}
function input(root: ParentNode, text: string) {
  const found = control(root, text).element;
  assert.ok(found instanceof page.window.HTMLInputElement); return found;
}
async function edit(element: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(page.window.HTMLInputElement.prototype, 'value')?.set;
    assert.ok(setter); setter.call(element, value);
    element.dispatchEvent(new page.window.Event('input', { bubbles: true }));
  });
}
async function pressEscape() {
  await act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(new page.window.KeyboardEvent('keydown', {
      key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
    }));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}
function ownedDialog(root: HTMLElement) {
  const content = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((element) =>
    resolveOwnedPortalRoot(element)?.anchor === root);
  assert.ok(content, '弹层应属于当前公开挂载根'); return content;
}
async function fixture(id: string, submit?: HostContext['submit'], invoke?: DeviceAccess['invoke'], providerId = 'android-device') {
  const owner = new AbortController();
  let calls = 0;
  const unavailable = async (): Promise<never> => { calls++; throw new Error('表单单元禁止真实任务、采集和设备调用'); };
  const reference = { providerId, generation: 'g1', localId: id };
  const capabilities = invoke ? [
    { id: 'packages', version: 1, scope: 'device', access: 'read', operation: 'test.packages' },
    { id: 'app.start', version: 1, scope: 'device', access: 'write', operation: 'test.start' },
  ] as const : [];
  const selected: ProvidedDevice = { reference, state: 'online', model: id,
    capabilities: capabilities.map(({ id, version }) => ({ id, version, available: true, reason: null })) };
  const provider = { id: providerId, generation: 'g1', version: '1',
    definition: { apiVersion: 1, platform: providerId === 'android-device' ? 'Android' : 'iOS', discoverOperation: 'discover', capabilities } };
  const listeners = new Set<(snapshot: DeviceSnapshot) => void>();
  let snapshot: DeviceSnapshot = { selection: reference, selected, providers: [provider],
    directories: [{ provider, observedAt: 1, discoveryJobId: 'observed', devices: [selected] }] };
  const serverDirectory = snapshot.directories;
  const context: HostContext = {
    apiVersion: 2, signal: owner.signal, submit: submit ?? unavailable, getJob: unavailable, cancelJob: unavailable,
    listOperations: async () => ({ data: [
      ...(submit ? ['start', 'pause', 'resume', 'stop', 'samples', 'inspect', 'capabilities', 'list'] : ['start'])
        .map((action) => ({ id: `performance.${action}`, title: action, input_schema: {} })),
      ...capabilities.map(({ operation, id }) => ({ id: operation, title: id, input_schema: { properties: {
        input: id === 'packages' ? { type: 'object', properties: { launcher: { type: 'boolean' } }, required: [] }
          : { type: 'object', properties: { package: { type: 'string' } }, required: ['package'] },
      } } })),
    ], logId: null }),
    subscribeOperations: () => () => {}, onDispose: (release) => release, onCleanup: () => () => {},
    artifacts: { upload: unavailable, download: unavailable },
    devices: { snapshot: () => snapshot,
      subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
      select(next) {
        const device = next ? { ...selected, reference: next } : null;
        snapshot = { ...snapshot, selection: next, selected: device,
          directories: [{ provider, observedAt: 2, discoveryJobId: 'new', devices: device ? [device] : [] }] };
        for (const listener of listeners) listener(snapshot);
      },
      refreshProviders: async () => ({ data: [provider], logId: null }),
      async refreshDirectories() {
        snapshot = { ...snapshot, directories: serverDirectory };
        for (const listener of listeners) listener(snapshot);
        return { data: serverDirectory, logId: null };
      },
      async refreshProvider(_id, _generation, signal) {
        if (snapshot.selection) {
          snapshot = { ...snapshot, selected: null, selection: null, directories: [] };
          for (const listener of listeners) listener(snapshot);
          await new Promise<void>((resolve) => setImmediate(resolve));
          signal.throwIfAborted();
        }
        const directory = { provider, observedAt: 3, discoveryJobId: 'refresh', devices: [selected] };
        snapshot = { ...snapshot, directories: [directory] };
        for (const listener of listeners) listener(snapshot);
        return { data: directory, logId: null };
      },
      invoke: invoke ?? unavailable },
  };
  const services = createPerformanceServices(context);
  const root = document.createElement('main'); document.body.append(root);
  root.dataset.deviceforgePlugin = 'deviceforge_performance'; root.dataset.deviceforgeGeneration = '1';
  root.dataset.deviceforgeExtension = `performance.${id}`;
  let release: Dispose = () => {};
  try {
    await act(async () => { release = hostUi().mountReact(root, createElement(PerformancePage, { services })); });
  } catch (error) {
    try { await act(async () => { await release(); }); }
    finally { owner.abort(); services.dispose(); root.remove(); }
    throw error;
  }
  return { root, services, calls: () => calls,
    async dispose() {
      try { await act(async () => { await release(); }); }
      finally { owner.abort(); services.dispose(); root.remove(); }
    },
  };
}

test('iOS 手动采集按流来源展示动态指标、缺测和明细，切换设备保留历史来源', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const device = { provider_id: 'ios-device', generation: 'g1', local_id: '0001-2' };
  const application = 'com.example.3d-game';
  const session = { id, state: 'completed', samples: 3, revision: 3, started_at: 1000, updated_at: 3000,
    request: { target: { device_id: device.local_id, package: application }, interval_ms: 1000, duration_secs: 60 },
    source: { plugin_id: device.provider_id, generation: 'g1', device, operation: 'plugin.ios-device.performance.stream' } };
  const process = { id: 'threads', label: '线程数', unit: '个', scope: 'process', value: 9 };
  const power = { id: 'power', label: '功率', unit: 'W', scope: 'device', value: -1.25 };
  const readings = [[process], [power, { ...process, value: null }], [{ ...process, value: 0 }, power]]
    .map((metrics, i) => ({ sequence: i + 1, captured_at: (i + 1) * 1000, pid: 42, metrics }));
  const calls: unknown[] = [];
  const instance = await fixture(device.local_id, async (operation, input) => {
    calls.push([operation, input]);
    const result = operation === 'performance.list' ? { sessions: [] }
      : operation === 'performance.samples' ? { session, readings, next_after: 3 } : session;
    return { data: { id: 'job', operation, status: 'succeeded', result, error: null }, logId: null };
  }, undefined, device.provider_id);
  const { root, services } = instance;
  try {
    assert.doesNotMatch(root.textContent ?? '', /归档录制|帧率|采样画面|PSS/);
    await act(async () => button(root, '开始采集').click());
    const dialog = ownedDialog(root);
    assert.doesNotMatch(dialog.textContent ?? '', /先启动应用/);
    await edit(input(dialog, '应用标识'), application);
    await act(async () => button(dialog, '开始采集').click());
    assert.deepEqual(calls[0], ['performance.start', { target: { device, application_id: application },
      interval_ms: 1000, duration_secs: 60 }]);
    if (!services.performance.snapshot().readings.length) await act(async () => button(root, '追加样本').click());
    assert.deepEqual([...root.querySelectorAll('[data-stream-metric]')].map((row) => row.getAttribute('data-stream-metric')),
      ['threads', 'power']);
    assert.match(root.textContent ?? '', /线程数 · 进程0 个/);
    assert.match(root.textContent ?? '', /功率 · 设备-1.25 W/);
    assert.doesNotMatch(root.textContent ?? '', /归档录制|帧率|采样画面|调用栈|CPU|PSS|RSS/);
    const axis = root.querySelector('[aria-label="线程数采样选择"]');
    assert.ok(axis);
    await act(async () => { axis.dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); });
    assert.match(root.textContent ?? '', /线程数 · 进程— 个/);
    await act(async () => services.devices.select({ providerId: 'android-device', generation: 'g2', localId: device.local_id }));
    assert.ok(root.querySelector('[data-stream-metric="power"]'));
    assert.doesNotMatch(root.textContent ?? '', /采样画面|CPU|PSS|RSS/);
    await act(async () => button(root, '会话与明细').click());
    const details = ownedDialog(root).textContent ?? '';
    assert.match(details, /PID 42/);
    assert.equal(ownedDialog(root).querySelector('ol'), null);
    await act(async () => button(ownedDialog(root), '采样点明细 · 3').click());
    assert.equal(ownedDialog(root).querySelectorAll('ol > li').length, 3);
    assert.match(details, /ios-device/);
    assert.doesNotMatch(details, /CPU 总占比|净电池功率|设备观测/);
    assert.equal(instance.calls(), 0);
  } finally { await instance.dispose(); }
});

test('两个历史入口自动读取，等待、失败、重试和切换会话均在当前抽屉反馈', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const readings = Array.from({ length: 26 }, (_, index) => ({
    sequence: index + 1, captured_at: 1000 + index * 1000, pid: 42, logical_cpus: 8,
    cpu_share_percent: 10, cpu_core_percent: 80, pss_kib: 1024, rss_kib: 2048,
  }));
  const session = { id, state: 'completed', samples: readings.length, revision: 1, started_at: 1000, updated_at: 26000,
    request: { target: { device_id: 'phone', package: 'org.test.app' }, interval_ms: 1000, duration_secs: 60 } };
  const requests: string[] = [];
  let retry = false;
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const instance = await fixture('phone', async (operation) => {
    requests.push(operation);
    if (operation === 'performance.list' && !retry) {
      await gate;
      throw new Error('历史读取失败');
    }
    const result = operation === 'performance.list' ? { sessions: [session], next_after_id: id }
      : operation === 'performance.samples' ? { session, readings, next_after: readings.length } : session;
    return { data: { id: 'job', operation, status: 'succeeded', result, error: null }, logId: null };
  });
  const { root } = instance;
  try {
    assert.equal(requests.length, 0);
    await act(async () => button(root, '会话与明细').click());
    const sheet = ownedDialog(root);
    assert.match(sheet.textContent ?? '', /正在读取历史会话/);
    assert.doesNotMatch(sheet.textContent ?? '', /还没有历史会话/);
    assert.equal(button(sheet, '刷新历史').disabled, true);
    await act(async () => release());
    assert.match(sheet.textContent ?? '', /读取历史会话失败/);
    assert.doesNotMatch(sheet.textContent ?? '', /还没有历史会话/);
    retry = true;
    await act(async () => button(sheet, '重试').click());
    const row = sheet.querySelector<HTMLButtonElement>('li button');
    assert.ok(row);
    assert.equal(row.dataset.feedback, 'press');
    assert.doesNotMatch(sheet.textContent ?? '', /加载更多/);
    await pressEscape();
    await act(async () => button(root, '查看已有会话').click());
    assert.deepEqual(requests, Array(3).fill('performance.list'));
    const item = ownedDialog(root).querySelector<HTMLButtonElement>('li button');
    assert.ok(item);
    await act(async () => item.click());
    assert.equal(instance.services.performance.snapshot().selection, id);
    assert.equal(item.isConnected, false);
    await act(async () => button(root, '会话与明细').click());
    const detail = ownedDialog(root);
    assert.equal(detail.querySelector('table'), null);
    await act(async () => button(detail, '采样点明细 · 26').click());
    assert.equal(detail.querySelectorAll('tbody tr').length, 25);
    await act(async () => button(detail, '下一页').click());
    assert.equal(detail.querySelectorAll('tbody tr').length, 1);
    assert.match(detail.querySelector('tbody')?.textContent ?? '', /^26/);
    await act(async () => button(detail, '收起明细 · 26').click());
    assert.equal(detail.querySelector('table'), null);
    assert.ok(!requests.includes('performance.start'));
  } finally { release(); await instance.dispose(); }
});

test('创建会话等待期间标明操作并阻止重复提交', async () => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const calls: string[] = [];
  const instance = await fixture('phone', async (operation) => {
    calls.push(operation);
    await gate;
    throw new Error('未连接测试设备');
  });
  try {
    await act(async () => button(instance.root, '开始采集').click());
    const dialog = ownedDialog(instance.root);
    await edit(input(dialog, '应用包名'), 'org.test.app');
    await act(async () => control(dialog, '先启动应用').label.click());
    await act(async () => button(dialog, '开始采集').click());
    assert.match(dialog.textContent ?? '', /正在创建会话/);
    const submit = button(dialog, '启动中…');
    assert.equal(submit.disabled, true);
    await act(async () => submit.click());
    await act(async () => button(dialog, '停止等待').click());
    assert.deepEqual(calls, ['performance.start']);
    assert.equal(input(dialog, '应用包名').value, 'org.test.app');
  } finally { release(); await instance.dispose(); }
});

test('截图预览保持打开时的画面，后续样本缺图时不清空原图', async () => {
  const { LiveFramePreview } = await import('../plugins/performance/src/components/LiveFramePreview/index.tsx');
  const { createRoot } = await import('react-dom/client');
  const container = document.createElement('main');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(LiveFramePreview, { url: 'blob:one', note: '截图 1' })));
    await act(async () => button(container, '查看当前画面').click());
    const image = document.querySelector('[role="dialog"] img');
    assert.equal(image?.getAttribute('src'), 'blob:one');
    await act(async () => root.render(createElement(LiveFramePreview, { url: null, note: null })));
    assert.equal(document.querySelector('[role="dialog"] img')?.getAttribute('src'), 'blob:one');
    await pressEscape();
    assert.equal(button(container, '查看当前画面').disabled, true);
  } finally { await act(async () => root.unmount()); container.remove(); }
});

test('性能刻度台按真实时间同步选点，追加不解锁，暂停跳到末尾不恢复采集', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const controls: string[] = [];
  let state = 'running';
  const readings = [0, 1250, 2000].map((offset, index) => ({
    sequence: index + 1, captured_at: 1000 + offset, pid: 123, logical_cpus: 8,
    cpu_share_percent: 10 + index, cpu_core_percent: 80 + index * 8,
    pss_kib: 1024 * 1024, rss_kib: index === 1 ? null : 2 * 1024 * 1024,
    fps: index === 1 ? 0 : index === 0 ? null : 120,
  }));
  const instance = await fixture('device1', async (operation, input) => {
    const action = operation.split('.').at(-1);
    if (action === 'pause' || action === 'resume' || action === 'stop') {
      assert.deepEqual(input, { session_id: id });
      controls.push(action);
      state = action === 'pause' ? 'paused' : 'running';
    }
    const session = {
      id, state, samples: readings.length, revision: controls.length + readings.length,
      request: { target: { device_id: 'device1', package: 'org.test.app' }, interval_ms: 500, duration_secs: 60 },
      source: { plugin_id: 'android-device', generation: 'g1', operation: 'plugin.android-device.performance',
        device: { provider_id: 'android-device', generation: 'g1', local_id: 'device1' } },
      started_at: 1000, updated_at: 6000, error: null,
    };
    const after = typeof input === 'object' && input !== null && 'after' in input && typeof input.after === 'number' ? input.after : 0;
    const result = action === 'samples' ? { session, readings: readings.slice(after), next_after: readings.length } : session;
    return { data: { id: 'test-job', operation, status: 'succeeded', result, error: null }, logId: null };
  });
  const { root, services } = instance;
  const click = async (label: string) => act(async () => { button(root, label).click(); });
  const cursors = () => [...root.querySelectorAll<HTMLElement>('[data-cursor]')].map((node) => node.style.left);
  try {
    await act(async () => { await services.performance.select(id, services.context.signal); });
    if (!services.performance.snapshot().readings.length) await click('追加样本');
    assert.deepEqual(cursors(), ['100%', '100%', '100%']);
    const axis = root.querySelector('[aria-label="CPU采样选择"]');
    assert.ok(axis);
    Object.defineProperty(axis, 'getBoundingClientRect', { value: () => ({ left: 10, width: 200 }) });
    const touch = async (type: string, clientY = 20) => {
      const event = new page.window.MouseEvent(type, { bubbles: true, clientX: 135, clientY });
      Object.assign(event, { pointerType: 'touch', pointerId: 5, isPrimary: true });
      await act(async () => { axis.dispatchEvent(event); });
    };
    await touch('pointerdown');
    assert.match(root.textContent ?? '', /跟随最新/);
    await touch('pointermove', 55);
    await touch('pointerup');
    await touch('pointerdown');
    await touch('pointercancel');
    await touch('pointerup');
    await touch('pointerdown');
    await touch('pointerup', 60);
    assert.deepEqual(cursors(), ['100%', '100%', '100%']);
    assert.match(root.textContent ?? '', /跟随最新/);
    await touch('pointerdown');
    await touch('pointerup', 22);
    assert.deepEqual(cursors(), ['62.5%', '62.5%', '62.5%']);
    const label = root.querySelector<HTMLElement>('[data-time-label]');
    assert.ok(label);
    assert.equal(label.style.getPropertyValue('--time-position'), '62.5%');
    assert.equal(label.parentElement?.dataset.side, 'left');
    await click('恢复跟随');
    await act(async () => { axis.dispatchEvent(new page.window.MouseEvent('pointerdown', { bubbles: true, clientX: 135 })); });
    assert.deepEqual(cursors(), ['62.5%', '62.5%', '62.5%']);
    assert.equal(root.querySelector('[aria-label="帧率当前读数"]')?.textContent, '0.0');
    assert.equal(root.querySelector('[aria-label="CPU当前读数"]')?.textContent, '11%');
    assert.equal(root.querySelector('[aria-label="PSS当前读数"]')?.textContent, '1.00');
    assert.match(root.querySelector('[aria-label="RSS当前读数"]')?.textContent ?? '', /—/);
    assert.ok(root.querySelector('path[stroke-dasharray]'));
    readings.push({ ...readings[2]!, sequence: 4, captured_at: 6000 });
    await click('追加样本');
    assert.match(root.textContent ?? '', /落后 3.75 s/);
    assert.deepEqual(cursors(), ['25%', '25%', '25%']);
    assert.equal(label.style.getPropertyValue('--time-position'), '25%');
    assert.equal(label.parentElement?.dataset.side, 'right');
    await click('暂停');
    assert.deepEqual(cursors(), ['25%', '25%', '25%']);
    await click('跳到末尾');
    assert.equal(root.querySelector('[aria-label="跳到末尾"]'), null);
    assert.doesNotMatch(root.textContent ?? '', /已锁定/);
    assert.deepEqual(controls, ['pause']);
    assert.deepEqual(cursors(), ['100%', '100%', '100%']);
    await click('继续');
    assert.deepEqual(controls, ['pause', 'resume']);
    await act(async () => { axis.dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'Home', bubbles: true })); });
    assert.equal(root.querySelector('[aria-label="帧率当前读数"]')?.textContent, '—');
    await click('恢复跟随');
    assert.deepEqual(cursors(), ['100%', '100%', '100%']);
    assert.match(root.textContent ?? '', /跟随最新/);
    assert.doesNotMatch(root.textContent ?? '', /版本基线/);
  } finally { await instance.dispose(); }
  assert.deepEqual(controls, ['pause', 'resume']);
});

test('性能刻度台完整绘制 72000 点双内存轨，画面轨末端只内移缩略图', async () => {
  const samples = Array.from({ length: 72_000 }, (_, index) => ({
    id: `point-${index}`, t: index / 20, fps: 60, cpu: 12,
    pssKib: 1024 * 1024, rssKib: index === 71999 ? 3 * 1024 * 1024 : 2 * 1024 * 1024,
    frameUrl: index === 71999 ? 'blob:last' : null, stacks: [], note: null,
  }));
  const root = document.createElement('main');
  document.body.append(root);
  const { createRoot } = await import('react-dom/client');
  const mounted = createRoot(root);
  try {
    await act(async () => {
      mounted.render(createElement(SampleBoard, { samples, span: 71999 / 20, selected: 71999,
        onSelect: () => {}, stackNote: '', frameNote: '', session: { running: true, following: true, follow: () => {} } }));
    });
    const rss = root.querySelector('path[stroke-dasharray]')?.getAttribute('d') ?? '';
    assert.ok(rss.endsWith('L1000 0'));
    assert.equal(rss.split(' L').length, samples.length);
    const strip = root.querySelector<HTMLElement>('[role="group"][aria-label="采样画面"]');
    assert.ok(strip);
    assert.equal(strip.querySelector<HTMLElement>('[aria-hidden]')?.style.left, '100%');
    const thumbnail = strip.querySelector('button');
    const label = root.querySelector<HTMLElement>('[data-time-label]');
    assert.ok(thumbnail && label);
    assert.equal(thumbnail.style.getPropertyValue('--time-position'), '100%');
    assert.equal(label.style.getPropertyValue('--time-position'), '100%');
    const frames = [0, 0.89, 1].map((time) => ({ t: time, frameUrl: 'blob:frame' }));
    assert.deepEqual(visibleFrameIndices(frames, 1, 1000, 2), [0, 2]);
    const plot = root.querySelector('[data-metric="帧率"] [data-cursor]')?.parentElement;
    assert.ok(plot);
    const compiler = await compile('@tailwind utilities;');
    const css = compiler.build([...plot.classList, ...strip.classList, ...thumbnail.classList, ...label.classList]);
    assert.match(css, /left:\s*clamp\(min\(45px,\s*50%\),\s*var\(--time-position\),\s*calc\(100% - 45px\)\)/);
    assert.match(css, /left:\s*clamp\(56px,\s*var\(--time-position\),\s*calc\(100% - 56px\)\)/);
    assert.match(css, /height:\s*180px/);
    assert.match(css, /height:\s*219px/);
    assert.match(css, /left:\s*calc\(var\(--start\) \+ var\(--readings\)\)/);
    assert.match(css, /right:\s*var\(--end\)/);
  } finally {
    await act(async () => mounted.unmount());
    root.remove();
  }
});

test('应用网格分批显示，搜索可直接命中首批以外的包名', async () => {
  const names = Array.from({ length: 65 }, (_, index) => 'org.test.app' + String(index).padStart(2, '0'));
  const instance = await fixture('phone', undefined, async () => ({
    data: { id: 'apps', operation: 'test.packages', status: 'succeeded', error: null,
      result: { result: { output: names.map((name) => 'package:' + name).join('\n') }, artifacts: [] } },
    logId: null,
  }));
  try {
    await act(async () => button(instance.root, '开始采集').click());
    const dialog = ownedDialog(instance.root);
    const count = () => dialog.querySelectorAll('[data-feedback="card"]').length;
    assert.equal(count(), 60);
    const search = dialog.querySelector<HTMLInputElement>('input[type=search]');
    assert.ok(search);
    await edit(search, 'app64');
    assert.equal(count(), 1);
    await act(async () => button(dialog, 'org.test.app64').click());
    assert.equal(input(dialog, '应用包名').value, 'org.test.app64');
    await edit(search, '');
    await act(async () => button(dialog, '显示更多应用（剩余 5）').click());
    assert.equal(count(), 65);
  } finally { await instance.dispose(); }
});

test('性能归档多实例标签只切换所属采样画面，时长和归档输入草稿互不覆盖', async () => {
  const first = await fixture('first'), second = await fixture('second');
  try {
    await act(async () => { button(first.root, '归档录制').click(); button(second.root, '归档录制').click(); });
    const firstSwitch = control(first.root, '采样画面'), secondSwitch = control(second.root, '采样画面');
    await act(async () => { secondSwitch.label.click(); });
    assert.equal(firstSwitch.element.getAttribute('aria-checked'), 'true');
    assert.equal(secondSwitch.element.getAttribute('aria-checked'), 'false');
    const duration = input(second.root, '时长（秒）'), interval = input(second.root, '间隔（毫秒）');
    await edit(duration, '1'); await edit(interval, '2000');
    assert.match(second.root.textContent ?? '', /不能超过录制时长/);
    await edit(duration, '9');
    assert.doesNotMatch(second.root.textContent ?? '', /不能超过录制时长/);
    assert.equal(input(first.root, '时长（秒）').value, '5');
    assert.equal(input(first.root, '间隔（毫秒）').value, '1000');
    await act(async () => { button(second.root, '归档与导出').click(); });
    const drawer = ownedDialog(second.root), restore = input(drawer, '录制任务 ID');
    await edit(restore, 'second-draft-job');
    await pressEscape();
    assert.equal(drawer.isConnected, false);
    await act(async () => { button(second.root, '归档与导出').click(); });
    assert.equal(input(ownedDialog(second.root), '录制任务 ID').value, 'second-draft-job');
    assert.equal(input(second.root, '时长（秒）').value, '9');
    assert.equal(input(second.root, '间隔（毫秒）').value, '2000');
    for (const root of [first.root, second.root, ownedDialog(second.root)]) {
      for (const label of root.querySelectorAll<HTMLLabelElement>('label[for]'))
        assert.equal(root.contains(document.getElementById(label.htmlFor)), true, '标签不得指向其他性能实例');
    }
    assert.equal(first.calls(), 0); assert.equal(second.calls(), 0);
  } finally { await first.dispose(); await second.dispose(); }
});

test('性能采集弹窗输入不继承144px标签列，独立标签及取消重开保留本实例草稿', async () => {
  const first = await fixture('collect-first'), second = await fixture('collect-second');
  try {
    await act(async () => { button(first.root, '开始采集').click(); });
    await act(async () => { button(second.root, '开始采集').click(); });
    const firstDialog = ownedDialog(first.root), secondDialog = ownedDialog(second.root);
    const fields = secondDialog.querySelector('section[aria-label="设备应用"]');
    assert.ok(fields);
    // 编译真实DOM上的工具类，证明适配规则实际生成；不把它当浏览器尺寸验收。
    const compiler = await compile('@theme { --spacing: 0.25rem; } @tailwind utilities;');
    const css = compiler.build([...fields.classList, ...secondDialog.classList]);
    assert.match(css, /@container \(width >= 620px\)/);
    assert.match(css, /grid-template-columns:\s*repeat\(6,\s*minmax\(0,\s*1fr\)\)/);
    assert.match(css, /grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
    assert.match(css, /max-height:\s*calc\(100dvh\s*-\s*2rem\)/);
    assert.match(css, /overflow-y:\s*auto/);
    for (const dialog of [firstDialog, secondDialog]) {
      for (const name of ['应用包名', '时长（秒）', '间隔（毫秒）']) {
        const field = control(dialog, name).label.parentElement;
        assert.ok(field);
        assert.doesNotMatch(page.window.getComputedStyle(field).gridTemplateColumns, /144px/,
          '采集输入不得遗留共享表单144px标签列');
      }
      for (const label of dialog.querySelectorAll<HTMLLabelElement>('label[for]'))
        assert.equal(dialog.contains(document.getElementById(label.htmlFor)), true, '采集弹层标签应属于当前实例');
    }
    const firstLaunch = control(firstDialog, '先启动应用'), secondLaunch = control(secondDialog, '先启动应用');
    await act(async () => { secondLaunch.label.click(); });
    assert.equal(firstLaunch.element.getAttribute('aria-checked'), 'true');
    assert.equal(secondLaunch.element.getAttribute('aria-checked'), 'false');
    await edit(input(secondDialog, '应用包名'), 'org.example.second');
    await edit(input(secondDialog, '时长（秒）'), '120');
    await edit(input(secondDialog, '间隔（毫秒）'), '250');
    assert.equal(input(firstDialog, '应用包名').value, '');
    assert.equal(input(firstDialog, '时长（秒）').value, '60');
    await act(async () => { button(secondDialog, '取消').click(); });
    assert.equal(secondDialog.isConnected, false); assert.equal(firstDialog.isConnected, true);
    await act(async () => { button(second.root, '开始采集').click(); });
    const reopened = ownedDialog(second.root);
    assert.equal(input(reopened, '应用包名').value, 'org.example.second');
    assert.equal(input(reopened, '时长（秒）').value, '120');
    assert.equal(input(reopened, '间隔（毫秒）').value, '250');
    assert.equal(control(reopened, '先启动应用').element.getAttribute('aria-checked'), 'false');
    await first.dispose();
    assert.equal(firstDialog.isConnected, false); assert.equal(reopened.isConnected, true);
    assert.equal(resolveOwnedPortalRoot(reopened)?.anchor === second.root, true);
    assert.equal(input(reopened, '应用包名').value, 'org.example.second');
    assert.equal(first.calls(), 0); assert.equal(second.calls(), 0);
  } finally { await first.dispose(); await second.dispose(); }
});

test('刷新失败后重开采集只补读服务器目录，不沿用旧错误或再次派发发现', async (t) => {
  const instance = await fixture('phone');
  try {
    const devices = instance.services.devices;
    const read = t.mock.method(devices, 'refreshDirectories');
    read.mock.mockImplementationOnce(async () => ({ data: [], logId: null }), 0);
    read.mock.mockImplementationOnce(async () => ({ data: [], logId: null }), 1);
    const discover = t.mock.method(devices, 'refreshProvider', async () => { throw new Error('发现超时'); });
    await act(async () => devices.select(null));
    await act(async () => button(instance.root, '开始采集').click());
    const empty = ownedDialog(instance.root);
    assert.equal(discover.mock.callCount(), 0);
    await act(async () => button(empty, '刷新设备').click());
    assert.match(empty.querySelector('[role=alert]')?.textContent ?? '', /发现超时/);
    await pressEscape();
    await act(async () => button(instance.root, '开始采集').click());
    const reopened = ownedDialog(instance.root);
    assert.equal(reopened.querySelector('[role=alert]'), null);
    assert.equal(read.mock.callCount(), 3);
    assert.equal(discover.mock.callCount(), 1);
    await act(async () => button(reopened, '选择设备 phone，phone').click());
    assert.equal(devices.snapshot().selection?.localId, 'phone');
  } finally { await instance.dispose(); }
});

test('空目录可在采集弹窗内刷新并点选设备，切回当前设备保留应用草稿', async (t) => {
  const instance = await fixture('phone');
  try {
    t.mock.method(instance.services.devices, 'refreshDirectories', async () => ({ data: [], logId: null }));
    await act(async () => instance.services.devices.select(null));
    await act(async () => button(instance.root, '开始采集').click());
    const empty = ownedDialog(instance.root);
    assert.match(empty.textContent ?? '', /暂无在线设备/);
    await act(async () => button(empty, '刷新设备').click());
    await act(async () => button(empty, '选择设备 phone，phone').click());
    assert.equal(instance.services.devices.snapshot().selection?.localId, 'phone');
    const dialog = ownedDialog(instance.root);
    await edit(input(dialog, '应用包名'), 'org.example');
    await act(async () => button(dialog, '切换设备').click());
    const current = button(dialog, '选择设备 phone，phone');
    assert.equal(current.getAttribute('aria-pressed'), 'true');
    await act(async () => current.click());
    assert.equal(input(dialog, '应用包名').value, 'org.example');
    await act(async () => button(dialog, '切换设备').click());
    await act(async () => button(dialog, '刷新设备').click());
    const refreshed = ownedDialog(instance.root);
    assert.equal(instance.services.devices.snapshot().selection, null);
    await act(async () => button(refreshed, '选择设备 phone，phone').click());
    assert.equal(instance.services.devices.snapshot().selection?.localId, 'phone');
    assert.equal(instance.calls(), 0);
  } finally { await instance.dispose(); }
});

test('采集目标按设备缓存应用，支持名称和包名搜索，切换设备后重新选择，提交时才启动应用', async () => {
  const requests: unknown[] = [];
  const instance = await fixture('phone', async (operation, input) => {
    requests.push([operation, input]);
    if (operation === 'performance.capabilities') return {
      data: { id: 'probe', operation, status: 'succeeded', result: {
        source: 'plugin.android-device', scope: 'main_process', fps: false,
        metrics: ['cpu_share_percent', 'cpu_core_percent', 'pss_kib', 'rss_kib'], max_samples: 3600, sample_timeout_ms: 10000,
      }, error: null }, logId: null,
    };
    throw new Error('已记录采集请求');
  }, async (action) => {
    requests.push([action.deviceId, action.capability, action.input]);
    const result = action.capability === 'packages' ? {
      output: 'package:com.example.maps\npackage:org.sample.mail',
      applications: [{ identifier: 'com.example.maps', label: '地图', icon: 'YWJj' },
        { identifier: 'org.sample.mail', label: '邮箱' }],
    } : {};
    return { data: { id: 'test-job', operation: action.capability === 'packages' ? 'test.packages' : 'test.start',
      status: 'succeeded', result: { result, artifacts: [] }, error: null }, logId: null };
  });
  try {
    assert.deepEqual(requests, []);
    await act(async () => button(instance.root, '开始采集').click());
    const dialog = ownedDialog(instance.root);
    const search = dialog.querySelector<HTMLInputElement>('input[type=search]');
    assert.ok(search);
    await edit(input(dialog, '间隔（毫秒）'), '49');
    assert.match(dialog.textContent ?? '', /50–60000/);
    await edit(input(dialog, '间隔（毫秒）'), '1000');
    await edit(search, '地图');
    assert.doesNotMatch(dialog.textContent ?? '', /邮箱/);
    assert.equal(button(dialog, '地图com.example.maps').dataset.feedback, 'card');
    assert.equal(dialog.querySelector('img')?.src, 'data:image/webp;base64,YWJj');
    await edit(search, 'EXAMPLE');
    await act(async () => button(dialog, '地图com.example.maps').click());
    assert.equal(input(dialog, '应用包名').value, 'com.example.maps');
    await act(async () => button(dialog, '取消').click());
    await act(async () => button(instance.root, '开始采集').click());
    assert.equal(button(ownedDialog(instance.root), '地图com.example.maps').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(requests, [['phone', 'packages', { launcher: true }]]);
    await act(async () => instance.services.devices.select({ providerId: 'android-device', generation: 'g1', localId: 'other' }));
    const other = ownedDialog(instance.root);
    assert.equal(input(other, '应用包名').value, '');
    assert.equal(button(other, '开始采集').disabled, true);
    await act(async () => button(other, '刷新应用列表').click());
    await act(async () => button(other, '邮箱org.sample.mail').click());
    await act(async () => button(other, '开始采集').click());
    assert.deepEqual(requests.slice(1), [
      ['other', 'packages', { launcher: true }], ['other', 'packages', { launcher: true }],
      ['performance.capabilities', { device: { provider_id: 'android-device', generation: 'g1', local_id: 'other' } }],
      ['other', 'app.start', { package: 'org.sample.mail' }],
      ['performance.start', { target: { device: { provider_id: 'android-device', generation: 'g1', local_id: 'other' },
        application_id: 'org.sample.mail' }, interval_ms: 1000, duration_secs: 60 }],
    ]);
  } finally { await instance.dispose(); }
});
