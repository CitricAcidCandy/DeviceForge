import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement, StrictMode } from 'react';
import { AutoProjection, projectionRequest, useAutoProjection } from '../src/auto-projection.ts';

test('选机后等待可见、在线和能力就绪，仅开播一次；停止、失败和重挂不重放', async t => {
  const dom = new JSDOM('<main></main>');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(dom.window.document.querySelector('main')!);
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.close();
    for (const name of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT']) Reflect.deleteProperty(globalThis, name);
  });
  let starts = 0, current = false;
  function Screen({ ready, running }: { ready: boolean; running: boolean }) {
    useAutoProjection(ready, running, () => { starts++; });
    return null;
  }
  const render = (value: (() => boolean) | null, ready = true, running = false, key = 'a') =>
    act(async () => root.render(createElement(StrictMode, null,
      createElement(AutoProjection, { value }, createElement(Screen, { ready, running, key })))));
  const first = projectionRequest(() => current);
  await render(null);
  await render(first);
  current = true;
  await render(first, false);
  assert.equal(starts, 0);
  await render(first);
  assert.equal(starts, 1);
  await render(first, false, true);
  await render(first);
  await render(first, true, false, 'remount');
  const existing = projectionRequest(() => true);
  await render(existing, false, true);
  await render(existing);
  assert.equal(starts, 1);
  const next = projectionRequest(() => true);
  await render(next);
  await render(next);
  assert.equal(starts, 2);
});
