import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { completed, choose, document, edit, editLocation, field, fixture, readContent } from './tool-view-fixture.ts';

const { SettingsComparison } = await import('../src/view/motion.tsx');
const { gsap } = await import('gsap');

test('双页核对：两个决定均返焦编辑器，关页不自动保存，切对象不残留旧快照', async () => {
  let revision = 40;
  const current = await fixture(async (operation) => {
    assert.equal(operation, 'plugin.settings.get');
    revision++;
    return completed(operation, { format_version: 1, revision: String(revision), section: 'general', value: { interval: revision } });
  });
  try {
    await readContent(current.root);
    const editor = field(current.root, '配置内容（JSON）');
    await edit(editor, '{"interval":5000}');
    await readContent(current.root);
    assert.equal(editor.value, '{"interval":5000}');
    const comparison = current.root.querySelector('[aria-label="配置读取结果核对"]');
    assert.ok(comparison && !comparison.closest('[hidden]'));
    await choose(current.root, '保留草稿，使用新修订');
    assert.equal(document.activeElement, editor);
    assert.equal(editor.value, '{"interval":5000}');
    assert.ok(comparison.closest('[hidden]'));
    await readContent(current.root);
    await choose(current.root, '采用读取结果');
    assert.equal(document.activeElement, editor);
    assert.deepEqual(JSON.parse(editor.value), { interval: 43 });
    assert.equal(current.calls.filter((call) => call.operation === 'plugin.settings.set').length, 0);
    await edit(editor, '{"interval":6000}');
    await readContent(current.root);
    await editLocation(current.root, '归属 ID', 'other');
    assert.equal(current.root.querySelector('[aria-label="配置读取结果核对"]'), null);
    await editLocation(current.root, '归属 ID', 'local');
    assert.equal(editor.value, '{"interval":6000}');
    assert.match(current.root.querySelector('[aria-label="配置读取结果核对"]')?.textContent ?? '', /44/);
  } finally { await current.dispose(); }
});

test('双页动画：反向保留中途几何，尺寸与身份变化清理，减少动态不启动时间线', async (unit) => {
  const root = document.createElement('div');
  document.body.append(root);
  const browser = document.defaultView;
  assert.ok(browser);
  const originalMatchMedia = window.matchMedia;
  let reduced = false;
  const listeners = new Set<() => void>();
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({
    get matches() { return reduced; },
    addEventListener(_type: string, listener: () => void) { listeners.add(listener); },
    removeEventListener(_type: string, listener: () => void) { listeners.delete(listener); },
  }) });
  unit.mock.method(HTMLElement.prototype, 'getBoundingClientRect', () => new browser.DOMRect(0, 0, 1104, 340));
  const originalTimeline = gsap.timeline;
  const animations: ReturnType<typeof gsap.timeline>[] = [];
  unit.mock.method(gsap, 'timeline', (options?: gsap.TimelineVars) => {
    const animation = originalTimeline({ ...options, paused: true });
    animations.push(animation);
    return animation;
  });
  const { createRoot } = await import('react-dom/client');
  const renderer = createRoot(root);
  const render = (open: boolean, identity = 'local/general') => renderer.render(createElement(SettingsComparison, {
    open, active: true, identity,
    current: createElement('textarea', { 'aria-label': '当前草稿' }),
    incoming: createElement('button', { type: 'button' }, '核对决定'),
  }));
  try {
    await act(async () => render(false));
    await act(async () => render(true));
    const frame = root.querySelector<HTMLElement>('[data-settings-comparison]');
    assert.ok(frame);
    const first = animations[0];
    assert.ok(first);
    await act(async () => { first.progress(0.5); });
    assert.notEqual(frame.style.gridTemplateColumns, '');
    assert.equal(frame.querySelector('button')?.style.width, '538px', '新结果按目标宽度排版，由外层裁切接入');
    await act(async () => render(false));
    assert.equal(first.parent, null);
    await act(async () => { window.dispatchEvent(new Event('resize')); });
    assert.equal(frame.style.gridTemplateColumns, '');
    assert.equal(frame.style.columnGap, '');
    assert.equal(frame.querySelector('button')?.style.width, '');
    assert.ok(frame.querySelector('button')?.closest('[hidden]'));
    reduced = true;
    for (const listener of listeners) listener();
    const count = animations.length;
    await act(async () => render(true));
    assert.equal(animations.length, count);
    assert.equal(frame.querySelector('button')?.closest('[hidden]'), null);
    reduced = false;
    await act(async () => render(false, 'other/general'));
    assert.equal(animations.length, count, '新对象不能继续旧对象的收束');
    assert.equal(frame.style.gridTemplateColumns, '');
    await act(async () => render(true, 'other/general'));
    const last = animations.at(-1);
    assert.ok(last);
    await act(async () => renderer.unmount());
    assert.equal(last.parent, null);
    assert.equal(listeners.size, 0);
  } finally {
    await act(async () => renderer.unmount());
    root.remove();
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: originalMatchMedia });
  }
});
