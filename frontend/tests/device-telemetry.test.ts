import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import type { DeviceRef, DeviceSnapshot, HostContext } from '@deviceforge/plugin-sdk';
import { createExtensionRegistry } from '../src/plugins/extensions/registry.ts';
import { createPerformanceState } from '../plugins/performance/src/performance/models/state.ts';
import type { PerformanceReading, PerformanceSession } from '../plugins/performance/src/performance/types/index.ts';
import { registerTelemetry } from '../plugins/performance/src/telemetry.ts';
import { useDeviceTelemetry } from '../plugins/devices/src/device-telemetry.ts';
import type { TelemetryPoint } from '../plugins/devices/src/device-telemetry.ts';

const reference = { providerId: 'android-device', generation: 'one', localId: 'phone' };
const now = 1_800_000_000_000;

function directory(target: DeviceRef | null): DeviceSnapshot {
  return {
    providers: target ? [{ id: target.providerId, generation: target.generation, version: '1',
      definition: { apiVersion: 1, platform: 'android', discoverOperation: 'discover', capabilities: [] } }] : [],
    directories: [], selection: target,
    selected: target && { reference: target, state: 'online', model: null, capabilities: [] },
  };
}

function session(id: string, target: DeviceRef | null = reference): PerformanceSession {
  return {
    id, request: { target: { device_id: reference.localId, package: 'sample.app' }, interval_ms: 1000, duration_secs: 120 },
    state: 'running', started_at: now - 120_000, updated_at: now, revision: 1, samples: 100,
    source: target && { plugin_id: target.providerId, generation: target.generation,
      operation: `plugin.${target.providerId}.performance.sample`,
      device: { provider_id: target.providerId, generation: target.generation, local_id: target.localId } },
  };
}

function reading(sequence: number, time = Date.now()): PerformanceReading {
  return { sequence, captured_at: time, pid: 123, logical_cpus: 8, cpu_share_percent: 12.5,
    cpu_core_percent: 100, fps: 0, pss_kib: 1536, rss_kib: 4096 };
}

function fixture(testCase: TestContext) {
  testCase.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const registry = createExtensionRegistry();
  const plugin = new AbortController(), view = new AbortController(), consumer = new AbortController();
  const listeners = new Set<(value: DeviceSnapshot) => void>();
  let snapshot = directory(reference), calls = 0;
  const forbidden = async (): Promise<never> => { calls++; throw new Error('只读遥测不允许设备或服务调用'); };
  function host(pluginId: string, signal: AbortSignal, generation = 1): HostContext {
    const base: HostContext = {
      signal, apiVersion: 2, listOperations: forbidden, submit: forbidden, getJob: forbidden, cancelJob: forbidden,
      subscribeOperations: () => () => {}, onDispose: (release) => release,
      devices: {
        snapshot: () => snapshot,
        subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
        select() { calls++; }, invoke: forbidden, refreshDirectories: forbidden, refreshProvider: forbidden, refreshProviders: forbidden,
      },
    };
    return registry.attach(pluginId, generation, base, base.onDispose);
  }
  const context = host('deviceforge_devices', consumer.signal);
  const state = createPerformanceState();
  const dom = new JSDOM('<div></div>');
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
  const root = createRoot(dom.window.document.body);
  let result: readonly TelemetryPoint[] = [];
  function Probe({ target }: { target: DeviceRef | null }) {
    result = useDeviceTelemetry(context, target);
    return null;
  }
  testCase.after(async () => {
    flushSync(() => root.unmount());
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
    dom.window.close();
    view.abort(); plugin.abort(); consumer.abort(); state.dispose();
    await registry.dispose();
    assert.equal(calls, 0);
    assert.equal(listeners.size, 0);
  });
  return {
    plugin, view, state, host, context,
    activate(generation = 1) {
      const id = 'deviceforge_performance';
      const observe = registerTelemetry(host(id, plugin.signal, generation), id);
      assert.ok(observe);
      observe(state, view.signal);
    },
    render(target: DeviceRef | null = reference) {
      flushSync(() => root.render(createElement(Probe, { target })));
      return result;
    },
    points: () => result,
    select(target: DeviceRef | null) {
      snapshot = directory(target);
      for (const listener of listeners) listener(snapshot);
    },
    page(value: PerformanceSession, readings: PerformanceReading[]) {
      const after = state.snapshot().nextAfter;
      assert.ok(state.acceptPage({ session: value, readings, next_after: readings.at(-1)?.sequence ?? after }, after));
    },
  };
}

test('抽屉启动采样通过性能服务回显，已有会话时跳过新建', async (testCase) => {
  await import('./official-business-imports.ts');
  const { registerPerformancePublicService } = await import('../plugins/performance/src/public-service.ts');
  const current = fixture(testCase);
  const id = 'deviceforge_performance';
  const host = current.host(id, current.plugin.signal);
  const calls: string[] = [];
  const sample = session('11111111-1111-4111-8111-111111111111');
  const request = { ...sample.request, interval_ms: 1000, duration_secs: 1800 };
  const result = { ...sample, request, samples: 1, state: 'completed' };
  let existing = true;
  const provider: HostContext = { ...host, async submit(operation, input) {
    calls.push(operation);
    if (operation.endsWith('.start')) assert.deepEqual(input, request);
    const value = operation.endsWith('.list')
      ? existing ? { sessions: [sample], next_after_id: sample.id } : { sessions: [] }
      : operation.endsWith('.samples') ? { session: result, readings: [reading(1)], next_after: 1 } : result;
    return { data: { id: 'job', operation, status: 'succeeded', result: JSON.parse(JSON.stringify(value)), error: null }, logId: 'test' };
  } };
  registerPerformancePublicService(provider, id, registerTelemetry(provider, id));
  const invoke = (settings = {}) => current.context.extensions!.callService(`${id}.api`, '1', {
    action: 'sampleOnLaunch', input: { ...request.target, provider_id: reference.providerId, generation: reference.generation, ...settings },
  }, current.view.signal);
  await assert.rejects(invoke({ duration_secs: 1801 }));
  await assert.rejects(invoke({ interval_ms: 999 }));
  await invoke();
  assert.deepEqual(calls, ['android.performance.list']);
  existing = false;
  await invoke();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(calls.slice(1), ['list', 'start', 'inspect', 'samples'].map((name) => `android.performance.${name}`));
  assert.deepEqual(current.render(), [{ time: now, fps: 0, cpu: 12.5, memory: 1.5 }]);
});

test('性能视图卸载后设备页仍读到最后一批，按采集时间逐点失效', (testCase) => {
  const current = fixture(testCase);
  current.activate();
  current.state.select('first');
  current.page(session('first'), [reading(1, now - 60_000), reading(2, now - 1000),
    { ...reading(3), fps: null, cpu_share_percent: null, pss_kib: null, rss_kib: null },
    { ...reading(4), fps: null, cpu_share_percent: null }, reading(5, now + 100)]);
  current.view.abort();
  current.state.dispose();
  assert.deepEqual(current.render(), [
    { time: now - 1000, fps: 0, cpu: 12.5, memory: 1.5 },
    { time: now, fps: null, cpu: null, memory: 1.5 },
  ]);
  flushSync(() => testCase.mock.timers.tick(59_000));
  assert.equal(current.points().length, 1);
  flushSync(() => testCase.mock.timers.tick(1000));
  assert.deepEqual(current.points(), []);
});

test('延迟加载只读来源，升序保留最近 60 点，切换引用及插件撤销立即清空', (testCase) => {
  const current = fixture(testCase);
  assert.deepEqual(current.render(), []);
  flushSync(() => {
    current.activate();
    current.state.select('first');
    current.page(session('first'), Array.from({ length: 65 }, (_, index) => reading(index + 1, now - index)));
  });
  assert.deepEqual(current.points().map((item) => item.time), Array.from({ length: 60 }, (_, index) => now - 59 + index));
  for (const target of [null, { ...reference, providerId: 'other' }, { ...reference, localId: 'other' },
    { ...reference, generation: 'two' }]) assert.deepEqual(current.render(target), []);
  assert.equal(current.render().length, 60);
  flushSync(() => current.plugin.abort());
  assert.deepEqual(current.points(), []);
});

test('重连不复活旧页，切换会话可从相同序号重新接收，换代拒收旧数据', (testCase) => {
  const current = fixture(testCase);
  current.activate();
  current.state.select('first');
  current.page(session('first'), [reading(1)]);
  assert.equal(current.render().length, 1);
  flushSync(() => {
    current.select(null);
    current.state.invalidateLive();
    current.select(reference);
    current.state.enableLive();
    current.page(session('first'), []);
  });
  assert.deepEqual(current.points(), []);
  flushSync(() => current.page(session('first'), [{ ...reading(2), fps: 48 }]));
  assert.deepEqual(current.points().map((item) => item.fps), [48]);
  flushSync(() => current.state.select('second'));
  assert.deepEqual(current.points(), []);
  flushSync(() => current.page(session('second'), [{ ...reading(1), fps: 55 }]));
  assert.deepEqual(current.points().map((item) => item.fps), [55]);
  const newer = { ...reference, generation: 'two' };
  flushSync(() => current.select(newer));
  assert.deepEqual(current.points(), []);
  flushSync(() => current.page(session('second'), [reading(2)]));
  assert.deepEqual(current.render(newer), []);
});

test('来源缺失、同名设备或代次不一致时不借当前设备补全', (testCase) => {
  const current = fixture(testCase);
  current.activate();
  for (const target of [null, { ...reference, providerId: 'other' }, { ...reference, generation: 'old' }]) {
    const value = session(JSON.stringify(target), target);
    current.state.select(value.id);
    current.page(value, [reading(1)]);
    assert.deepEqual(current.render(), []);
  }
});
