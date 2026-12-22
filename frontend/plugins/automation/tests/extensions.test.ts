import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import type {
  Dispose, HostContext, JsonValue, PluginContributions, ServiceContribution, SurfaceContribution,
  SurfaceDefinition, SurfacePresentationOptions, SurfaceRef, WorkspaceContributions, WorkspaceViewContext,
  WorkspaceViewDefinition,
} from '@deviceforge/plugin-sdk';
import { registerCompositionStartupImports } from '../../../tests/composition-startup-imports.ts';
import type { AutomationServices } from '../src/services.ts';
import type { AutomationSequence } from '../src/model/types/index.ts';

const imports = registerCompositionStartupImports();
after(() => imports.dispose());
const { registerAutomationExtensions, stepContext } = await import('../src/extensions.ts');
const { requireSequence } = await import('../src/model/utils/rules.ts');
const steps: AutomationSequence['steps'] = [
  { at_ms: 5, action: { kind: 'key', code: 4 } },
  { at_ms: 10, action: { kind: 'text', text: 'private' } },
  { at_ms: 15, action: { kind: 'tap', x: 0, y: 0 } },
];

function fixture() {
  const owner = new AbortController(), releases: Dispose[] = [];
  const definitions: SurfaceDefinition[] = [], contributions: SurfaceContribution[] = [];
  const listeners = new Set<() => void>(), features = ['surface.owner@1'];
  const views: WorkspaceViewDefinition[] = [], services: ServiceContribution[] = [];
  const presented: (SurfacePresentationOptions & { layout?: string })[] = [], updated: JsonValue[] = [];
  let available = false, disposed = 0;
  const dispose = () => { disposed++; };
  const host = {
    signal: owner.signal, onDispose: (release: Dispose) => releases.push(release),
    ui: { register(input: WorkspaceContributions) { views.push(...input.views!); return dispose; } },
    extensions: {
      register(input: PluginContributions) { services.push(...input.services!); return dispose; },
      callService(id: string, version: string, input: JsonValue, signal: AbortSignal) {
        assert.equal(id, 'custom.step.apply'); assert.equal(version, '1');
        return services[0]!.invoke(input, host, signal);
      },
      surfaces: {
        features,
        define(input: SurfaceDefinition) { definitions.push(input); return { ref: input, dispose }; },
        contribute(input: SurfaceContribution) { contributions.push(input); return { dispose }; },
        list() { return available ? [{ state: 'active' }] : []; },
        subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); },
        present(_ref: SurfaceRef, options: SurfacePresentationOptions) {
          presented.push(options); return { dispose, updateContext: (value: JsonValue) => updated.push(value) };
        },
      },
    },
  } as unknown as HostContext;
  const refs = registerAutomationExtensions(host, 'custom');
  assert.ok(refs?.bind);
  const call = (value: JsonValue, signal = owner.signal) => host.extensions!.callService('custom.step.apply', '1', value, signal);
  return { refs, host, views, services, definitions, contributions, presented, updated, features, listeners, call,
    disposed: () => disposed,
    show(value: boolean) { available = value; for (const notify of listeners) notify(); },
    async close() { owner.abort(); for (const release of releases.reverse()) await release(); },
  };
}

test('按实际身份登记扩展、视图和服务，旧宿主可省略扩展面', async () => {
  assert.equal(registerAutomationExtensions({} as HostContext, 'custom'), undefined);
  const f = fixture();
  assert.deepEqual(f.definitions.map(d => [d.id, d.version, d.accepts.map(a => a.kind)]), [
    ['custom.workspace-tools', '1', ['action', 'view']], ['custom.run-result', '1', ['action', 'view']],
    ['custom.step-editor', '1', ['view']],
  ]);
  assert.ok(f.definitions.every(d => d.accepts.every(a => a.dataSchema === true) && d.features?.length === 1));
  assert.equal(f.views[0]?.id, 'custom.step-properties');
  assert.equal(f.contributions[0]?.id, 'custom.edit-parameters');
  assert.deepEqual(f.contributions[0]?.surface, f.refs.editor);
  assert.equal(f.services[0]?.id, 'custom.step.apply');
  await f.close(); assert.equal(f.disposed(), 6);
});

test('编辑只覆盖选中步骤，限制相邻时间、同类动作、单次提交和实例生命周期', async () => {
  const f = fixture(), page = new AbortController();
  const a = stepContext(steps, 1), b = stepContext(steps, 1);
  assert.notEqual(a.editId, b.editId);
  assert.deepEqual(a.action, { kind: 'text' });
  const writes: AutomationSequence['steps'][number][] = [];
  const release = f.refs.bind!(a, steps[1]!, page.signal, next => writes.push(next));
  f.refs.bind!(b, steps[1]!, page.signal, () => assert.fail('禁止跨实例写入'));
  const request = { editId: a.editId, at_ms: 15 };
  for (const invalid of [{ at_ms: 4 }, { at_ms: 16 }, { at_ms: 5.5 }, { device_id: 'other' },
    { action: { kind: 'text', text: '中文' } }, { action: { kind: 'key', code: 4 } },
    { action: { kind: 'text', text: 'ok', run: true } }])
    await assert.rejects(f.call({ ...request, ...invalid }));
  await assert.rejects(f.call(request, AbortSignal.abort()));
  assert.equal(writes.length, 0);
  assert.deepEqual((await f.call(request)).data, { applied: true });
  assert.deepEqual(writes, [{ at_ms: 15, action: steps[1]!.action }]);
  requireSequence({ device_id: 'test', steps: [steps[0], writes[0], steps[2]] });
  await assert.rejects(f.call(request)); release();
  page.abort(); await assert.rejects(f.call({ ...request, editId: b.editId }));
  await f.close(); await assert.rejects(f.call(request));
});

test('无贡献不占位，布局按能力降级，选中滑动后通过公开服务反向并保存', async (unit) => {
  const browser = new JSDOM('<main></main><aside></aside>', { pretendToBeVisual: true });
  const w = browser.window, document = w.document;
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: w, document, HTMLElement: w.HTMLElement, Node: w.Node,
    Element: w.Element, MutationObserver: w.MutationObserver, HTMLInputElement: w.HTMLInputElement,
    requestAnimationFrame: w.requestAnimationFrame.bind(w), cancelAnimationFrame: w.cancelAnimationFrame.bind(w),
    getComputedStyle: w.getComputedStyle.bind(w), IS_REACT_ACT_ENVIRONMENT: true })) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  w.HTMLElement.prototype.scrollIntoView = () => {};
  unit.after(() => {
    w.close();
    for (const [key, original] of saved) {
      if (original) Object.defineProperty(globalThis, key, original); else Reflect.deleteProperty(globalThis, key);
    }
  });
  const { installPublicUi } = await import('../../../src/app/public-ui.ts');
  const reset = installPublicUi();
  const { createRoot } = await import('react-dom/client');
  const { AutomationSurface } = await import('../src/AutomationSurface.tsx');
  const { DeviceAutomation } = await import('../src/components/DeviceAutomation/index.tsx');
  const f = fixture(), root = createRoot(document.querySelector('main')!);
  let unmount: Dispose | undefined;
  try {
    const render = (historical: boolean) => act(async () => root.render(createElement(AutomationSurface, {
      host: f.host, surface: f.refs.result, layout: 'menu', value: { jobId: 'previous', operation: 'click.repeat', dispatched: 3, historical },
    })));
    await render(false);
    assert.equal(document.querySelector('main')!.childElementCount, 0);
    assert.equal(f.presented.length, 0);
    await act(async () => f.show(true));
    assert.equal('layout' in f.presented[0]!, false);
    await render(true);
    assert.deepEqual(f.updated, [{ jobId: 'previous', operation: 'click.repeat', dispatched: 3, historical: true }]);
    await act(async () => f.show(false));
    assert.equal(f.disposed(), 1);
    assert.equal(document.querySelector('main')!.childElementCount, 0);
    f.features.push('surface.layouts@1');
    await act(async () => f.show(true));
    const state = { result: { data: [{ id: 'plugin.automation.sequence.run' }] } };
    const selection = { providerId: 'android', generation: '1', localId: 'demo' };
    const runs: AutomationSequence[] = [];
    const services = { context: f.host, extensions: f.refs,
      operations: { snapshot: () => state, subscribe: () => () => {} },
      devices: { subscribe: () => () => {}, snapshot: () => ({ selection, selected: { state: 'online' },
        providers: [{ id: 'android', generation: '1', definition: { discoverOperation: 'plugin.android-device.list' } }] }) },
      automation: { refreshOperations: async () => {}, runSequence: async (sequence: AutomationSequence) => {
        requireSequence(sequence); runs.push(sequence);
        return { data: { device_id: 'demo', dispatched: 1, completed: true, effect_confirmed: false }, job: { id: 'job1' } };
      } },
    } as unknown as AutomationServices;
    const device = (visible: boolean, current = selection) => act(async () => root.render(createElement(DeviceAutomation, {
      services, visible, ready: true, snapshot: { selection: current, selected: null, providers: [], directories: [] },
    })));
    const click = async (name: string) => {
      const button = Array.from(document.querySelectorAll('button')).find(b =>
        (b.getAttribute('aria-label') ?? b.textContent?.trim()) === name);
      assert.ok(button, name); await act(async () => button.click());
    };
    await device(true);
    await click('添加第一个步骤'); await click('滑动'); await click('添加到流程');
    await click('编辑步骤 1');
    const entry = f.presented.at(-1)!;
    assert.equal(entry.layout, 'inline');
    const instance: WorkspaceViewContext = {
      signal: f.host.signal, subscribeVisibility: () => () => {},
      snapshot: () => ({
        instanceId: 'editor', pluginId: 'custom', workspaceId: 'test', visible: true, generation: 1,
        provider: { pluginId: 'custom', viewId: f.views[0]!.id }, providerGeneration: 1, state: 'ready', reason: null,
        target: { surface: { ...f.refs.editor! }, contributionId: f.contributions[0]!.id, context: entry.context, data: null },
      }),
    };
    await act(async () => { unmount = await f.views[0]!.mount(document.querySelector('aside')!, f.host, instance); });
    await click('反向滑动'); await click('应用修改');
    assert.match(document.querySelector('li')!.textContent!, /300, 300 → 100, 100/);
    assert.equal(runs.length, 0);
    await click('运行流程');
    assert.deepEqual(runs, [{ device_id: 'demo', steps: [{ at_ms: 0, action: {
      kind: 'swipe', x1: 300, y1: 300, x2: 100, y2: 100, duration_ms: 300,
    } }] }]);
    const result = { jobId: 'job1', operation: 'sequence.run', dispatched: 1, historical: false };
    assert.equal(f.presented.at(-1)?.layout, 'menu');
    assert.deepEqual(f.presented.at(-1)?.context, result);
    await device(true, { ...selection, localId: 'second' });
    assert.deepEqual(f.updated.at(-1), { ...result, historical: true });
    await click('编辑步骤 1');
    const previous = f.presented.at(-1)!.context as { editId: string };
    await device(false);
    await assert.rejects(f.call({ editId: previous.editId, at_ms: 0 }));
    assert.equal(f.listeners.size, 0);
  } finally {
    await act(async () => { await unmount?.(); root.unmount(); });
    await f.close(); await reset();
  }
});
