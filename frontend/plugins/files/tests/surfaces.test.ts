import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import type { Dispose, HostContext, SurfaceDefinition, SurfacePresentationOptions, SurfaceRef } from '@deviceforge/plugin-sdk';
import createFilesPlugin from '../src/index.ts';
import { ArtifactSurface } from '../src/artifact-surface.ts';

const plugin = createFilesPlugin({ id: 'deviceforge_files', version: '1.0.0', apiVersion: 2 });
const actions = 'deviceforge_files.artifact.actions', preview = 'deviceforge_files.artifact.preview';

test('文件插件激活定义两个独立扩展面，旧宿主仍可注册文件页', async () => {
  const definitions: SurfaceDefinition[] = [], cleanup: Dispose[] = [];
  const features = ['surface.owner@1', 'surface.layouts@1'];
  const removed: string[] = [];
  let pages = 0;
  const host = {
    ui: { register() { pages++; }, readLayout: () => null }, onDispose: (release: Dispose) => cleanup.push(release),
  };
  await plugin.activate?.(host as unknown as HostContext);
  await plugin.activate?.({ ...host, extensions: { surfaces: {
    features: [...features, 'surface.presentation.floating@1', 'surface.presentation.content-fit@1'], define(definition: SurfaceDefinition) {
      definitions.push(definition);
      return { dispose() { removed.push(definition.id); } };
    },
  } } } as unknown as HostContext);
  assert.equal(pages, 2);
  assert.deepEqual(definitions.map((d) => [d.id, d.version, d.accepts]), [
    [actions, '1', [{ kind: 'action', dataSchema: true }]], [preview, '1', [{ kind: 'view', dataSchema: true }]],
  ]);
  for (const definition of definitions) {
    assert.deepEqual(definition.features, definition.id === actions ? features
      : [...features, 'surface.presentation.floating@1', 'surface.presentation.content-fit@1']);
    assert.deepEqual(definition.contextSchema, {
      type: 'object', additionalProperties: false, required: ['artifactId', 'filename', 'mediaType'],
      properties: { artifactId: { type: 'string' }, filename: { type: 'string' }, mediaType: { type: 'string' } },
    });
  }
  for (const release of cleanup) await release();
  assert.deepEqual(removed, [actions, preview]);
});

test('产物操作和预览随条件贡献、选择和撤销变化，旧版省略 layout', async (t) => {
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
  const listeners = new Set<() => void>();
  const shown = new Map<string, SurfacePresentationOptions & { layout?: string }>();
  let active = false, disposed = 0;
  const signal = new AbortController().signal;
  const surfaces = {
    features: ['surface.layouts@1'], define() {},
    subscribe(notify: () => void) { listeners.add(notify); return () => listeners.delete(notify); },
    list(ref: SurfaceRef, value: { mediaType: string }) {
      return [{ state: active && (ref.id === actions || value.mediaType === 'text/plain') ? 'active' : 'suppressed' }];
    },
    present(ref: SurfaceRef, options: SurfacePresentationOptions) {
      assert.equal(ref.version, '1');
      assert.equal(options.signal, signal);
      assert.ok(target.contains(options.anchor));
      shown.set(ref.id, options);
      return { dispose() { disposed++; if (shown.get(ref.id) === options) shown.delete(ref.id); } };
    },
  };
  const host = { signal, extensions: { surfaces } } as unknown as HostContext;
  const render = (id: string, mediaType: string) => act(() => {
    const metadata = { id, mediaType, filename: id, size: 12, sha256: 'private', createdAt: 1 };
    root.render(createElement(Fragment, null, ...(['actions', 'preview'] as const).map((kind) =>
      createElement(ArtifactSurface, { key: kind, kind, metadata, host }))));
  });
  await render('one', 'text/plain');
  assert.equal(target.childElementCount, 0);
  await act(() => { active = true; listeners.forEach((notify) => notify()); });
  assert.equal(shown.get(actions)?.layout, 'menu');
  assert.equal(shown.get(preview)?.layout, 'tabs');
  assert.deepEqual(shown.get(preview)?.context, { artifactId: 'one', filename: 'one', mediaType: 'text/plain' });
  await render('one', 'text/plain');
  assert.equal(disposed, 0);
  surfaces.features = [];
  await render('two', 'application/zip');
  assert.equal(disposed, 2);
  assert.equal(shown.has(preview), false);
  assert.deepEqual(shown.get(actions)?.context, { artifactId: 'two', filename: 'two', mediaType: 'application/zip' });
  assert.equal('layout' in shown.get(actions)!, false);
  await act(() => { active = false; listeners.forEach((notify) => notify()); });
  assert.equal(target.childElementCount, 0);
  assert.equal(shown.size, 0);
  await act(() => root.render(null));
  assert.equal(listeners.size, 0);
});
