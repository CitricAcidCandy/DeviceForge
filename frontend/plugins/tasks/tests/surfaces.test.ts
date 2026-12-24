import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import type {
  Dispose, HistoricalJob, HostContext, JsonValue, SurfaceDefinition, SurfacePresentationOptions, SurfaceRef, WorkspaceViewContext,
} from '@deviceforge/plugin-sdk';
import { createTasksPlugin } from '../src/index.ts';
import { JobSurface, TaskSurfaceOwner } from '../src/job-surface.ts';

const pluginId = 'sample_tasks';
const actions = 'sample_tasks.job.actions', result = 'sample_tasks.job.result';

test('单任务扩展面跟随清单身份，只注册操作与结果各自允许的贡献类型', async () => {
  const definitions: SurfaceDefinition[] = [], cleanup: Dispose[] = [];
  const features = ['surface.owner@1', 'surface.layouts@1'];
  const removed: string[] = [];
  const host = {
    ui: { register() {}, readLayout: () => null }, onDispose: (release: Dispose) => cleanup.push(release),
    extensions: { surfaces: {
      features: [...features, 'surface.presentation.floating@1', 'surface.presentation.content-fit@1'], define(definition: SurfaceDefinition) {
        definitions.push(definition);
        return { dispose() { removed.push(definition.id); } };
      },
    } },
  } as unknown as HostContext;
  await createTasksPlugin({ id: pluginId, version: '1.0.0' }).activate?.(host);
  assert.deepEqual(definitions.map((d) => [d.id, d.version, d.accepts]), [
    [actions, '1', [{ kind: 'action', dataSchema: true }]], [result, '1', [{ kind: 'view', dataSchema: true }]],
  ]);
  for (const definition of definitions) {
    assert.deepEqual(definition.features, definition.id === actions ? features
      : [...features, 'surface.presentation.floating@1', 'surface.presentation.content-fit@1']);
    assert.deepEqual(definition.contextSchema, {
      type: 'object', additionalProperties: false, required: ['jobId', 'operation', 'status'],
      properties: { jobId: { type: 'string' }, operation: { type: 'string' }, status: { type: 'string' } },
    });
  }
  for (const release of cleanup) await release();
  assert.deepEqual(removed, [actions, result]);
});

test('同一任务更新上下文，换任务、隐藏、撤销、卸载时释放旧呈现', async (t) => {
  const dom = new JSDOM('<main></main>');
  Object.assign(globalThis, { window: dom.window, IS_REACT_ACT_ENVIRONMENT: true });
  const target = dom.window.document.querySelector('main')!;
  const root = createRoot(target);
  t.after(async () => {
    await act(() => root.unmount());
    dom.window.close();
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  });
  const listeners = new Set<() => void>(), visibility = new Set<() => void>();
  const shown = new Map<string, SurfacePresentationOptions & { layout?: string }>();
  const updates: JsonValue[] = [];
  let visible = true, active = false, disposed = 0;
  const signal = new AbortController().signal;
  const instance = {
    signal, snapshot: () => ({ visible }),
    subscribeVisibility(notify: () => void) { visibility.add(notify); return () => visibility.delete(notify); },
  } as unknown as WorkspaceViewContext;
  const surfaces = {
    features: ['surface.layouts@1'], define() {},
    subscribe(notify: () => void) { listeners.add(notify); return () => listeners.delete(notify); },
    list: () => active ? [{ state: 'active' }] : [],
    present(ref: SurfaceRef, options: SurfacePresentationOptions) {
      assert.ok(target.contains(options.anchor));
      assert.equal(options.signal, signal);
      assert.equal(ref.version, '1');
      shown.set(ref.id, options);
      return {
        updateContext(value: JsonValue) { updates.push(value); },
        dispose() { disposed++; if (shown.get(ref.id) === options) shown.delete(ref.id); },
      };
    },
  };
  const host = { signal, extensions: { surfaces } } as unknown as HostContext;
  const render = (id: string, status: HistoricalJob['status']) => act(() => {
    const job = { id, status, operation: 'sample.run', input: { secret: true }, result: { raw: true }, error: null, createdAt: 1 };
    root.render(createElement(TaskSurfaceOwner.Provider, { value: { pluginId, instance } },
      createElement(JobSurface, { host, job, kind: 'actions' }), createElement(JobSurface, { host, job, kind: 'result' })));
  });
  await render('a', 'running');
  assert.equal(target.childElementCount, 0);
  await act(() => { active = true; listeners.forEach((notify) => notify()); });
  assert.equal(shown.get(actions)?.layout, 'menu');
  assert.equal(shown.get(result)?.layout, 'tabs');
  assert.deepEqual(shown.get(actions)?.context, { jobId: 'a', operation: 'sample.run', status: 'running' });
  await render('a', 'succeeded');
  await render('a', 'succeeded');
  assert.equal(disposed, 0);
  assert.deepEqual(updates, Array(2).fill({ jobId: 'a', operation: 'sample.run', status: 'succeeded' }));
  await render('b', 'succeeded');
  assert.equal(disposed, 2);
  assert.deepEqual(shown.get(result)?.context, { jobId: 'b', operation: 'sample.run', status: 'succeeded' });
  await act(() => { visible = false; visibility.forEach((notify) => notify()); });
  assert.equal(shown.size, 0);
  surfaces.features = [];
  await act(() => { visible = true; visibility.forEach((notify) => notify()); });
  assert.equal('layout' in shown.get(result)!, false);
  await act(() => { active = false; listeners.forEach((notify) => notify()); });
  assert.equal(target.childElementCount, 0);
  assert.equal(shown.size, 0);
  await act(() => { active = true; listeners.forEach((notify) => notify()); });
  await act(() => root.render(null));
  assert.equal(shown.size, 0);
  assert.equal(listeners.size + visibility.size, 0);
});
