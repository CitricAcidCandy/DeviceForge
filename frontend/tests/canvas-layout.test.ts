import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import { useCanvasLayout } from '../plugins/device-views/src/pages/devices/screen/canvas-layout.ts';

const { window } = new JSDOM('<!doctype html>', { pretendToBeVisual: true });
const { document, DOMRect } = window;
const observers = new Set<() => void>();
const globals = {
  window, document, MutationObserver: window.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: class {
    callback: () => void;
    constructor(callback: () => void) { this.callback = callback; }
    observe() { observers.add(this.callback); }
    disconnect() { observers.delete(this.callback); }
  },
};
const original = Object.getOwnPropertyDescriptors(globalThis);
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
after(() => {
  window.close();
  for (const key of Object.keys(globals)) {
    const descriptor = original[key];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});
const { createRoot } = await import('react-dom/client');

function overlap(a: DOMRect, b: DOMRect) {
  return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
}

// JSDOM 没有排版引擎。用可变的 CSS 像素矩形模拟 flex 舞台，包含非零原点与分数像素。
function canvas(width: number, height: number) {
  const stage = document.createElement('div');
  stage.innerHTML = '<header><div><span></span></div><div><div data-canvas-toolbar></div></div></header>' +
    '<div class="media-canvas-area"><div class="media-frame"><video></video></div></div><div data-studio-dock></div>';
  const ref = { current: stage };
  const root = createRoot(document.createElement('div'));
  const toolbar = stage.querySelector<HTMLElement>('[data-canvas-toolbar]')!;
  const area = stage.querySelector<HTMLElement>('.media-canvas-area')!;
  const frame = area.firstElementChild as HTMLElement;
  const dock = stage.querySelector<HTMLElement>('[data-studio-dock]')!;
  const size = { width, height, zoom: 1, ratio: 0.46 };
  const rect = (x: number, y: number, w: number, h: number) => new DOMRect(x + 95.25, y + 31.5, w, h);
  const margin = (name: string) => parseFloat(stage.style.getPropertyValue('--canvas-' + name)) || 0;
  stage.getBoundingClientRect = () => rect(0, 0, size.width, size.height);
  stage.querySelector('header')!.getBoundingClientRect = () => rect(16, 16, size.width - 32, 36);
  stage.querySelector('span')!.getBoundingClientRect = () => rect(16, 16, 108, 36);
  toolbar.getBoundingClientRect = () => {
    const w = 144 + toolbar.childElementCount * 40;
    return rect(size.width - 16 - w, 16, w, 36);
  };
  area.getBoundingClientRect = () => rect(16, 22 + margin('top'), size.width - 32 - margin('right'), size.height - 111 - margin('top'));
  frame.getBoundingClientRect = () => {
    const box = area.getBoundingClientRect();
    const h = Math.min(box.height - 38, (box.width - 38) / size.ratio) * size.zoom;
    const w = h * size.ratio + 18;
    return new DOMRect(box.left + Math.max(10, (box.width - w) / 2) - area.scrollLeft,
      box.top + Math.max(10, (box.height - h - 18) / 2) - area.scrollTop, w, h + 18);
  };
  dock.getBoundingClientRect = () => rect(8, size.height - 74, size.width - 16, 42);
  let layout: ReturnType<typeof useCanvasLayout>;
  function Probe({ open }: { open: boolean }) { layout = useCanvasLayout(ref, open); return null; }
  function render(open: boolean) { act(() => root.render(createElement(Probe, { open }))); }
  async function buttons(count: number) {
    await act(async () => { toolbar.innerHTML = '<button data-canvas-button></button>'.repeat(count); });
  }
  function check() {
    const { top, right, width, height } = layout.panelStyle;
    const panel = rect(size.width - Number(right) - Number(width), Number(top), Number(width), Number(height));
    assert.ok(panel.width > 0 && panel.height > 0);
    assert.equal(overlap(panel, stage.getBoundingClientRect()), panel.width * panel.height);
    for (const node of [frame, toolbar, dock, area.querySelector('nav')]) {
      if (!node) continue;
      const box = node.getBoundingClientRect();
      const visible = node === frame && size.zoom > 1 ? area.getBoundingClientRect() : box;
      assert.equal(overlap(panel, visible), 0, node.outerHTML);
    }
    return panel;
  }
  render(false);
  return { stage, area, size, frame, buttons, render, check, margin, slots: () => layout.slots, close: () => act(() => root.unmount()) };
}

test('无贡献保持原布局，容量扣除原生控件并包含更多，热卸载复原', async () => {
  const c = canvas(492, 780);
  assert.equal(c.stage.style.length, 0);
  assert.equal(c.slots(), 5);
  await c.buttons(5);
  assert.equal(c.slots(), 5);
  assert.ok(c.margin('top') > 0);
  c.size.width = 318;
  act(() => observers.forEach(update => update()));
  assert.equal(c.slots(), 1);
  await c.buttons(1);
  assert.equal(c.slots(), 1);
  await c.buttons(0);
  assert.equal(c.stage.style.length, 0);
  c.close();
  assert.equal(observers.size, 0);
});

test('双画布独立，优先使用右侧留白，最近任务条变化后重新分区', async () => {
  const a = canvas(1160.5, 800);
  const b = canvas(374, 620);
  await a.buttons(1);
  await b.buttons(1);
  const before = a.frame.getBoundingClientRect();
  a.render(true);
  b.render(true);
  assert.deepEqual(a.frame.getBoundingClientRect(), before);
  assert.equal(a.margin('right'), 0);
  const wide = a.check();
  const narrow = b.check();
  assert.ok(narrow.bottom < b.area.getBoundingClientRect().top);
  const apps = document.createElement('nav');
  apps.className = 'studio-recents';
  apps.getBoundingClientRect = () => {
    const area = a.area.getBoundingClientRect();
    return new DOMRect(area.left + 16, area.bottom - 72, area.width - 32, 72);
  };
  await act(async () => { a.area.append(apps); });
  assert.ok(a.margin('right') > 0);
  a.check();
  await act(async () => { apps.remove(); });
  assert.deepEqual(a.check(), wide);
  a.close();
  assert.equal(a.stage.style.length, 0);
  assert.deepEqual(b.check(), narrow);
  b.close();
  assert.equal(observers.size, 0);
});

test('旋转、放大滚动和全屏尺寸变化时重排，保留播放器和缩放', async () => {
  const c = canvas(840, 704);
  const player = c.frame.firstChild;
  await c.buttons(2);
  c.render(true);
  c.check();
  c.size.ratio = 2.15;
  await act(async () => { c.frame.dataset.orientation = 'landscape'; });
  c.check();
  assert.ok(c.margin('right') > 0);
  c.size.zoom = 2;
  c.area.scrollLeft = 100;
  c.area.scrollTop = 34;
  await act(async () => { c.frame.style.setProperty('--frame-zoom', '2'); });
  c.check();
  c.size.width = 410.5;
  act(() => { document.dispatchEvent(new window.Event('fullscreenchange')); });
  assert.ok(c.check().bottom < c.area.getBoundingClientRect().top);
  assert.equal(c.area.scrollLeft, 100);
  assert.equal(c.area.scrollTop, 34);
  assert.equal(c.frame.firstChild, player);
  assert.equal(c.frame.style.getPropertyValue('--frame-zoom'), '2');
  c.render(false);
  assert.equal(c.margin('right'), 0);
  c.close();
  assert.equal(c.stage.style.length, 0);
});

test('避开底部备用操作区，隐藏后容量清零，销毁后忽略过期测量', async () => {
  const c = canvas(718, 660);
  await c.buttons(1);
  c.render(true);
  const actions = document.createElement('div');
  actions.dataset.canvasBottom = '';
  actions.getBoundingClientRect = () => new DOMRect(215, 475, 328, 200);
  await act(async () => { c.stage.append(actions); });
  assert.equal(overlap(c.check(), actions.getBoundingClientRect()), 0);
  const update = [...observers][0]!;
  c.size.width = 0;
  act(update);
  assert.equal(c.slots(), 0);
  assert.equal(c.stage.style.length, 0);
  c.size.width = 368;
  act(update);
  assert.ok(c.margin('top') > 0);
  c.close();
  update();
  window.dispatchEvent(new window.Event('resize'));
  assert.equal(c.stage.style.length, 0);
});
