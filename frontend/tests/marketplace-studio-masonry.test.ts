import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, useState } from 'react';
import { JSDOM } from 'jsdom';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

function Item({ id, warning }: { id: string; warning: boolean }) {
  const [count, setCount] = useState(0);
  return createElement('article', { 'data-item': id },
    createElement('button', { onClick: () => setCount((value) => value + 1) }, `${id}:${count}`),
    createElement('input', { defaultValue: id, 'aria-label': id }),
    warning ? createElement('p', { role: 'status' }, '组件状态需要检查，保留此条目的真实操作入口。') : null);
}

async function fixture(unit: TestContext, supported = true) {
  const parser = registerCompositionStartupImports();
  const browser = new JSDOM('<!doctype html><main></main>', { pretendToBeVisual: true });
  const w = browser.window;
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: w, document: w.document,
    HTMLElement: w.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  let width = 1140;
  Object.defineProperty(w.HTMLElement.prototype, 'clientWidth', { configurable: true,
    get() { return this.hasAttribute('data-studio-masonry') ? width : 0; } });
  const observers: ControlledObserver[] = [];
  class ControlledObserver implements ResizeObserver {
    disconnected = false;
    readonly targets = new Set<Element>();
    readonly callback: ResizeObserverCallback;
    constructor(callback: ResizeObserverCallback) { this.callback = callback; observers.push(this); }
    observe(target: Element) { this.targets.add(target); }
    unobserve(target: Element) { this.targets.delete(target); }
    disconnect() { this.disconnected = true; this.targets.clear(); }
    fire() { this.callback([], this); }
  }
  const support = (enabled: boolean) => Object.defineProperty(w, 'ResizeObserver', {
    configurable: true, writable: true, value: enabled ? ControlledObserver : undefined,
  });
  support(supported);
  const { StudioMasonry } = await import('../plugins/marketplace/src/workbench/studio/masonry.tsx');
  const { createRoot } = await import('react-dom/client');
  const target = w.document.querySelector('main'); assert.ok(target);
  const root = createRoot(target);
  let unmounted = false;
  const unmount = async () => { if (!unmounted) { unmounted = true; await act(async () => root.unmount()); } };
  unit.after(async () => {
    try { await unmount(); }
    finally {
      parser.dispose(); browser.window.close();
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  });
  const render = async (ids: readonly string[], active = true, warning = '') => {
    await act(async () => root.render(createElement(StudioMasonry,
      { layoutKey: ids.join(':'), active, children: ids.map((id) => createElement(Item, { id, warning: warning === id, key: id })) })));
  };
  const surface = () => { const value = target.querySelector<HTMLElement>('[data-studio-masonry]'); assert.ok(value); return value; };
  const item = (id: string) => { const value = target.querySelector<HTMLElement>(`[data-item="${id}"]`); assert.ok(value); return value; };
  const columns = () => { const value = surface().firstElementChild; assert.ok(value); return [...value.children]; };
  const assignments = () => columns().map((column) => [...column.querySelectorAll('[data-item]')].map((node) => node.getAttribute('data-item')));
  const latest = () => { const value = observers.at(-1); assert.ok(value); return value; };
  return { target, document: w.document, render, surface, item, columns, assignments, latest, observers, unmount,
    resize: (value: number) => { width = value; }, windowResize: () => w.dispatchEvent(new w.Event('resize')) };
}

test('成熟瀑布库按实际容器宽度分列，每列独立顺序续排而不生成横向行轨道', async (unit) => {
  const state = await fixture(unit);
  const ids = Array.from({ length: 12 }, (_, index) => `resource-${index}`);
  await state.render(ids);
  assert.equal(state.surface().getAttribute('data-masonry-library'), 'react-responsive-masonry');
  assert.deepEqual(state.assignments(), [[ids[0], ids[3], ids[6], ids[9]], [ids[1], ids[4], ids[7], ids[10]], [ids[2], ids[5], ids[8], ids[11]]]);
  for (const [width, count] of [[480, 1], [600, 2], [915, 2], [1000, 3], [1459, 3], [1460, 4], [1895, 4]] as const) {
    state.resize(width); await act(async () => state.latest().fire());
    assert.equal(state.columns().length, count, 'JSDOM窗口宽始终不变，列数跟随宿主实际内容宽度');
    assert.deepEqual(state.assignments(), Array.from({ length: count }, (_, column) => ids.filter((_, index) => index % count === column)));
  }
});

test('状态内容变化不按高度重分配资源，保留按钮、焦点与局部输入', async (unit) => {
  const state = await fixture(unit);
  const ids = Array.from({ length: 12 }, (_, index) => `resource-${index}`);
  await state.render(ids);
  const originalItems = ids.map((id) => state.item(id));
  const assignments = state.assignments();
  const originalParents = originalItems.map((item) => item.parentElement?.parentElement);
  const button = state.item('resource-0').querySelector('button'); assert.ok(button);
  const input = state.item('resource-0').querySelector('input'); assert.ok(input);
  await act(async () => { button.click(); input.value = '保留草稿'; input.focus(); });
  await state.render(ids, true, 'resource-0');
  assert.ok(state.item('resource-0').querySelector('[role="status"]'));
  assert.deepEqual(ids.map((id) => state.item(id)), originalItems);
  assert.deepEqual(originalItems.map((item) => item.parentElement?.parentElement), originalParents);
  assert.deepEqual(state.assignments(), assignments);
  assert.equal(state.document.activeElement, input);
  assert.equal(input.value, '保留草稿'); assert.equal(button.textContent, 'resource-0:1');
  assert.equal(state.observers.length, 1, '只观察内容容器，不为每次启停订阅并测量卡片高度');
});

test('1、3、12项及筛选均无重复资源，无观察器时按窗口事件更新实际容器列数并回收监听', async (unit) => {
  const state = await fixture(unit, false);
  const ids = Array.from({ length: 12 }, (_, index) => `resource-${index}`);
  await state.render(ids.slice(0, 1));
  const retained = state.item('resource-0');
  const layout = state.surface().firstElementChild as HTMLElement;
  const readingWidth = layout.style.getPropertyValue('--marketplace-column-width');
  assert.notEqual(readingWidth, '', '库移除空列后，少量结果仍接收当前容器断点对应的阅读宽度');
  for (const selection of [ids.slice(0, 3), ids, ids.filter((_, index) => index % 2 === 0)]) {
    await state.render(selection);
    assert.equal(state.item('resource-0'), retained);
    assert.equal(layout.style.getPropertyValue('--marketplace-column-width'), readingWidth, '条目数量不改变当前阅读列宽');
    const rendered = [...state.target.querySelectorAll('[data-item]')].map((item) => item.getAttribute('data-item'));
    assert.deepEqual(rendered.sort(), [...selection].sort());
    assert.equal(new Set(rendered).size, selection.length);
  }
  const button = retained.querySelector('button'); assert.ok(button);
  await act(async () => button.click()); assert.equal(button.textContent, 'resource-0:1');
  state.resize(700); await act(async () => state.windowResize());
  assert.equal(state.columns().length, 2);
  const narrowWidth = layout.style.getPropertyValue('--marketplace-column-width');
  assert.notEqual(narrowWidth, readingWidth, '阅读列宽随实际容器断点变化');
  await state.render(ids, false);
  state.resize(1900); await act(async () => state.windowResize());
  assert.equal(state.columns().length, 2, '隐藏时移除窗口后备监听，保留原列而不抢先重排');
  await state.render(ids, true);
  assert.equal(state.columns().length, 4);
  assert.notEqual(layout.style.getPropertyValue('--marketplace-column-width'), narrowWidth);
  await state.unmount();
  await act(async () => state.windowResize());
  assert.equal(state.target.childElementCount, 0);
});

test('隐藏、恢复与卸载断开容器观察，旧代及卸载后回调不覆写当前分列', async (unit) => {
  const state = await fixture(unit);
  const ids = ['resource-0', 'resource-1', 'resource-2', 'resource-3'];
  await state.render(ids);
  const previous = state.latest();
  await state.render(ids, false);
  assert.equal(previous.disconnected, true);
  const dormant = state.assignments();
  state.resize(700);
  await act(async () => previous.fire());
  assert.deepEqual(state.assignments(), dormant);
  await state.render(ids, true);
  const resumed = state.latest(); assert.notEqual(resumed, previous);
  assert.equal(state.columns().length, 2);
  const stable = state.assignments();
  state.resize(1900);
  await act(async () => previous.fire()); assert.deepEqual(state.assignments(), stable);
  await state.unmount(); assert.equal(resumed.disconnected, true);
  await act(async () => resumed.fire()); assert.equal(state.target.childElementCount, 0);
});
