import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import type { MarketplaceEntry } from '../plugins/marketplace/src/model/index.ts';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

function entry(id: string, bundled: boolean): MarketplaceEntry {
  return {
    metadata_version: 1, id, name: 'AI 助手', kind: 'plugin', version: '1.0.0',
    summary: '当前条目明确提供的功能简介。', description: '只验证展示与输入，不执行真实插件。',
    keywords: [], categories: ['function'], applies_to: ['deviceforge'], supports_mcp: 'none',
    supports_agent: false, restart_policy: 'none', platforms: [], architectures: [],
    source: 'https://preview-market.example.test', sourceName: '预览测试来源',
    details: { plugin_kind: 'browser', bundled },
  };
}

test('官方功能对象仅由精确随附身份认领，同名第三方不套用且不改写原资料', async (unit) => {
  const parser = registerCompositionStartupImports(); assert.deepEqual(parser.diagnostics, []);
  unit.after(() => { parser.dispose(); });
  const { presentationFor } = await import('../plugins/marketplace/src/workbench/studio/presentation.ts');
  const cases = [
    ['deviceforge_ai', 'ai'], ['deviceforge_automation', 'automation'],
    ['deviceforge_frida', 'frida'], ['deviceforge_files', 'files'],
  ] as const;
  for (const [id, kind] of cases) {
    const official = entry(id, true), before = structuredClone(official);
    const presentation = presentationFor(official); assert.ok(presentation);
    assert.equal(presentation.kind, kind);
    assert.ok(presentation.sections.length > 0);
    assert.ok(presentation.steps.length > 0);
    assert.deepEqual(official, before, '展示映射不向真实条目补充虚构运行资料');
    for (const thirdParty of [
      entry(id, false), entry(`${id}_third_party`, true),
      { ...entry(id, true), details: { plugin_kind: 'browser', bundled: 'true' } },
    ]) {
      const previous = structuredClone(thirdParty);
      assert.equal(presentationFor(thirdParty), undefined, '名称相同或标识近似均不能替代精确随附身份');
      assert.deepEqual(thirdParty, previous);
    }
  }
  assert.equal(presentationFor(entry('third_party_ai_assistant', false)), undefined);
});

test('预览稳定停留后只播一轮并停在结果，内部焦点移动保留进度且业务按钮即时可用', async (unit) => {
  const state = await fixture(unit);
  await state.render({ initialPhase: 0 });
  await state.pointer(true);
  await state.advance(149);
  assert.deepEqual(state.frame(), { phase: 0, playing: false });
  await state.advance(1);
  assert.deepEqual(state.frame(), { phase: 0, playing: true });
  const surface = state.surface();
  const action = surface.querySelector<HTMLButtonElement>('button'); assert.ok(action);
  const input = surface.querySelector<HTMLInputElement>('input'); assert.ok(input);
  await state.advance(500);
  await act(async () => { action.focus(); input.focus(); });
  await state.advance(900);
  assert.deepEqual(state.frame(), { phase: 1, playing: true }, '内部换焦点不重新排队或跳回第一步');
  await state.advance(1400);
  assert.deepEqual(state.frame(), { phase: 2, playing: true });
  assert.equal(state.writes(), 0, '步骤推进不执行插件业务');
  assert.equal(action.disabled, false);
  await act(async () => { action.click(); });
  assert.equal(state.writes(), 1, '显式输入在动画尚未结束时即可执行一次');
  await state.advance(1400);
  assert.deepEqual(state.frame(), { phase: 2, playing: false });
  assert.equal(state.pending().length, 0);
  await state.advance(14000);
  assert.deepEqual(state.frame(), { phase: 2, playing: false }, '持续停留不循环播放');
  assert.equal(state.surface() === surface, true);
  assert.equal(surface.querySelector('input') === input, true);
  assert.equal(input.value, '保留的草稿');
  assert.equal(state.writes(), 1);
  await state.unmount();
  assert.equal(state.pending().length, 0);
  assert.equal(state.listenerCount(), 0);
  assert.equal(state.network(), 0);
});

test('触屏和减少动态不启动预览，各种离开及身份变更撤销计时且晚回调不越代写入', async (unit) => {
  const state = await fixture(unit, true);
  await state.render();
  assert.deepEqual(state.frame(), { phase: 2, playing: false }, '初始减少动态直接给出结果态');
  await state.pointer(true);
  assert.equal(state.pending().length, 0);
  await state.reduce(false);
  await state.render({ identity: 'preview:touch' });
  const beforeTouch = state.scheduledCount();
  await state.pointer(true, 'touch');
  assert.equal(state.pending().length, 0);
  assert.equal(state.scheduledCount(), beforeTouch, '触摸接近不安排悬停预览');
  await state.render({ identity: 'preview:noninteractive', interactive: false });
  await state.pointer(true);
  assert.equal(state.pending().length, 0, '非交互预览保持可读但不安排播放');
  await state.render({ identity: 'preview:short-hover' });
  await state.pointer(true); await state.advance(149);
  const waiting = state.pending(); assert.ok(waiting.length > 0);
  await state.pointer(false);
  assert.equal(state.pending().length, 0, '未达到稳定停留时间即离开也撤销启动');
  const beforeLate = state.scheduledCount();
  await state.fireLate(waiting);
  assert.equal(state.frame().playing, false);
  assert.equal(state.scheduledCount(), beforeLate);
  const cancellations = ['pointerleave', 'blur', 'intersection', 'document', 'active', 'reduced', 'identity'] as const;
  for (const reason of cancellations) {
    await state.hide(false); await state.reduce(false);
    await state.render({ identity: `preview:${reason}` });
    await state.intersect(true);
    await state.pointer(true); await state.advance(150);
    assert.equal(state.frame().playing, true, `先形成真实在途播放：${reason}`);
    const callbacks = state.pending(); assert.ok(callbacks.length > 0);
    if (reason === 'pointerleave') await state.pointer(false);
    else if (reason === 'blur') {
      const input = state.surface().querySelector<HTMLInputElement>('input'); assert.ok(input);
      await act(async () => { input.focus(); state.outside.focus(); });
    } else if (reason === 'intersection') await state.intersect(false);
    else if (reason === 'document') await state.hide(true);
    else if (reason === 'active') await state.render({ identity: `preview:${reason}`, active: false });
    else if (reason === 'reduced') await state.reduce(true);
    else await state.render({ identity: 'preview:replacement' });
    assert.equal(state.pending().length, 0, `离开时清除本轮全部计时：${reason}`);
    assert.equal(state.frame().playing, false);
    const stable = state.frame(), scheduled = state.scheduledCount();
    // 主动送达已取消函数验证代际守卫；受控时钟不能作为真实浏览器运动或帧率证据。
    await state.fireLate(callbacks);
    assert.deepEqual(state.frame(), stable, `旧计时不能覆盖取消后的状态：${reason}`);
    assert.equal(state.scheduledCount(), scheduled, `旧回调不能续排新一轮：${reason}`);
  }
  await state.hide(false); await state.reduce(false);
  await state.render({ identity: 'preview:dispose' });
  await state.intersect(true);
  await state.pointer(true); await state.advance(150);
  const pending = state.pending(); assert.ok(pending.length > 0);
  const surface = state.surface();
  await state.unmount();
  const detached = surface.outerHTML, scheduled = state.scheduledCount();
  assert.equal(state.pending().length, 0);
  assert.equal(state.listenerCount(), 0);
  await state.fireLate(pending);
  assert.equal(surface.outerHTML, detached);
  assert.equal(state.scheduledCount(), scheduled);
  assert.equal(state.pending().length, 0);
  assert.equal(state.writes(), 0); assert.equal(state.network(), 0);
});

test('离屏或页面隐藏后恢复只保留当前步骤，同一次悬停与焦点必须真实离开再进入才重播', async (unit) => {
  const state = await fixture(unit);
  for (const reason of ['intersection', 'document'] as const) {
    await state.render({ identity: `preview:resume:${reason}` });
    await state.intersect(true);
    const surface = state.surface();
    const input = surface.querySelector<HTMLInputElement>('input'); assert.ok(input);
    if (reason === 'intersection') await state.pointer(true);
    else await act(async () => { input.focus(); });
    await state.advance(1550);
    assert.deepEqual(state.frame(), { phase: 1, playing: true });
    const callbacks = state.pending(); assert.ok(callbacks.length > 0);
    if (reason === 'intersection') await state.intersect(false);
    else await state.hide(true);
    assert.deepEqual(state.frame(), { phase: 1, playing: false });
    assert.equal(state.pending().length, 0);
    const scheduled = state.scheduledCount();
    if (reason === 'intersection') await state.intersect(true);
    else await state.hide(false);
    assert.deepEqual(state.frame(), { phase: 1, playing: false }, '恢复可见不是一次新的输入意图');
    assert.equal(state.pending().length, 0);
    await state.advance(10000);
    await state.fireLate(callbacks);
    assert.deepEqual(state.frame(), { phase: 1, playing: false }, '持续悬停或保留焦点不归零、不续播');
    assert.equal(state.scheduledCount(), scheduled, '恢复与旧回调均不安排第二轮播放');
    assert.equal(state.surface() === surface, true);
    assert.equal(surface.querySelector('input') === input, true);
    assert.equal(input.value, '保留的草稿');
    if (reason === 'intersection') {
      await state.pointer(false); await state.pointer(true);
    } else {
      await act(async () => { state.outside.focus(); });
      await act(async () => { input.focus(); });
    }
    await state.advance(149);
    assert.deepEqual(state.frame(), { phase: 1, playing: false }, '新输入仍须稳定停留才开始');
    await state.advance(1);
    assert.deepEqual(state.frame(), { phase: 0, playing: true }, '真实离开后重入才允许新一轮');
    if (reason === 'intersection') await state.pointer(false);
    else await act(async () => { state.outside.focus(); });
    assert.equal(state.pending().length, 0);
    assert.equal(state.writes(), 0);
  }
  const identity = 'preview:resume:active-cache';
  await state.render({ identity, initialPhase: 0 });
  await state.intersect(true);
  const surface = state.surface();
  const input = surface.querySelector<HTMLInputElement>('input'); assert.ok(input);
  await state.pointer(true);
  await act(async () => { input.focus(); });
  await state.advance(1550);
  assert.deepEqual(state.frame(), { phase: 1, playing: true });
  const callbacks = state.pending(); assert.ok(callbacks.length > 0);
  await state.render({ identity, active: false, initialPhase: 0 });
  assert.deepEqual(state.frame(), { phase: 1, playing: false }, '停用保留当前步骤，不倒退到旧缓存');
  assert.equal(state.pending().length, 0);
  await state.render({ identity, active: false, initialPhase: 2 });
  assert.deepEqual(state.frame(), { phase: 1, playing: false }, '停用期间缓存更新不触发播放');
  const scheduled = state.scheduledCount();
  await state.render({ identity, active: true, initialPhase: 2 });
  assert.deepEqual(state.frame(), { phase: 2, playing: false }, '恢复同步另一视图产生的最新结果缓存');
  assert.equal(state.surface() === surface, true);
  assert.equal(surface.querySelector('input') === input, true);
  assert.equal(input.ownerDocument.activeElement === input, true, '缓存同步保留原内部焦点');
  assert.equal(input.value, '保留的草稿');
  assert.equal(state.pending().length, 0);
  await state.advance(10000);
  await state.fireLate(callbacks);
  assert.deepEqual(state.frame(), { phase: 2, playing: false }, '持续原悬停与焦点及旧回调均不能覆盖恢复结果');
  assert.equal(state.scheduledCount(), scheduled);
  assert.equal(state.pending().length, 0);
  assert.equal(state.writes(), 0);
  await state.pointer(false);
  await act(async () => { state.outside.focus(); });
  await state.pointer(true);
  await act(async () => { input.focus(); });
  await state.advance(149);
  assert.deepEqual(state.frame(), { phase: 2, playing: false });
  await state.advance(1);
  assert.deepEqual(state.frame(), { phase: 0, playing: true }, '离开并重新进入后才从最新结果开始新一轮');
  await state.pointer(false);
  await act(async () => { state.outside.focus(); });
  assert.equal(state.writes(), 0);
  await state.unmount();
  assert.equal(state.listenerCount(), 0);
  assert.equal(state.pending().length, 0);
  assert.equal(state.network(), 0);
});

interface PlaybackProperties {
  identity?: string;
  active?: boolean;
  interactive?: boolean;
  initialPhase?: 0 | 1 | 2;
}
interface Scheduled { readonly id: number; readonly due: number; readonly run: () => void; }

async function fixture(unit: TestContext, reducedAtStart = false) {
  const parser = registerCompositionStartupImports();
  assert.deepEqual(parser.diagnostics, []);
  const browser = new JSDOM('<!doctype html><html><body><main></main><button id="outside">其他区域</button></body></html>', {
    url: 'http://127.0.0.1:7031/#/marketplace', pretendToBeVisual: true,
  });
  const w = browser.window;
  let reduced = reducedAtStart, hidden = false, now = 0, sequence = 0, writes = 0, network = 0;
  const scheduled = new Map<number, Scheduled>();
  const mediaListeners = new Set<() => void>();
  const visibilityListeners = new Set<EventListenerOrEventListenerObject>();
  const observers: ControlledObserver[] = [];
  class ControlledObserver implements IntersectionObserver {
    readonly root = null;
    readonly rootMargin = '0px';
    readonly thresholds = [0];
    readonly targets = new Set<Element>();
    disconnected = false;
    readonly callback: IntersectionObserverCallback;
    constructor(callback: IntersectionObserverCallback) { this.callback = callback; observers.push(this); }
    observe(target: Element) { this.targets.add(target); }
    unobserve(target: Element) { this.targets.delete(target); }
    disconnect() { this.disconnected = true; this.targets.clear(); }
    takeRecords(): IntersectionObserverEntry[] { return []; }
    deliver(target: Element, visible: boolean) {
      const bounds = target.getBoundingClientRect();
      this.callback([{ target, isIntersecting: visible, intersectionRatio: visible ? 1 : 0,
        time: now, boundingClientRect: bounds, intersectionRect: bounds, rootBounds: null }], this);
    }
  }
  Object.defineProperties(w, {
    IntersectionObserver: { configurable: true, value: ControlledObserver },
    matchMedia: { configurable: true, value: () => ({
      media: '(prefers-reduced-motion: reduce)', get matches() { return reduced; },
      addEventListener(_type: string, listener: () => void) { mediaListeners.add(listener); },
      removeEventListener(_type: string, listener: () => void) { mediaListeners.delete(listener); },
    }) },
  });
  Object.defineProperty(w.document, 'hidden', { configurable: true, get: () => hidden });
  const addDocumentListener = w.document.addEventListener.bind(w.document);
  const removeDocumentListener = w.document.removeEventListener.bind(w.document);
  unit.mock.method(w.document, 'addEventListener', (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
    if (type === 'visibilitychange') visibilityListeners.add(listener);
    addDocumentListener(type, listener, options);
  });
  unit.mock.method(w.document, 'removeEventListener', (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
    if (type === 'visibilitychange') visibilityListeners.delete(listener);
    removeDocumentListener(type, listener, options);
  });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: w, document: w.document, navigator: w.navigator, HTMLElement: w.HTMLElement,
    Element: w.Element, Node: w.Node, Event: w.Event, IntersectionObserver: ControlledObserver,
    getComputedStyle: w.getComputedStyle.bind(w), IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  unit.mock.method(w, 'setTimeout', (callback: TimerHandler, delay = 0, ...parameters: unknown[]) => {
    assert.equal(typeof callback, 'function', '预览计时必须使用可回收函数');
    const id = ++sequence;
    scheduled.set(id, { id, due: now + delay, run: () => { if (typeof callback === 'function') callback(...parameters); } });
    return id;
  });
  unit.mock.method(w, 'clearTimeout', (id: number | undefined) => { if (id !== undefined) scheduled.delete(id); });
  unit.mock.method(globalThis, 'fetch', async () => { network++; throw new Error('功能预览单元禁止真实网络'); });
  const { createRoot } = await import('react-dom/client');
  const { usePreviewPlayback } = await import('../plugins/marketplace/src/workbench/studio/use-preview-playback.ts');
  const main = w.document.querySelector('main'); assert.ok(main);
  const target = main;
  const outside = w.document.getElementById('outside'); assert.ok(outside);
  function Host({ identity = 'preview:first', ...properties }: PlaybackProperties) {
    const playback = usePreviewPlayback({ identity, ...properties });
    return createElement('div', { ref: playback.root, ...playback.handlers,
      'data-preview-host': true, 'data-phase': playback.phase, 'data-playing': playback.playing },
    createElement('button', { type: 'button', onClick: () => { writes++; } }, '执行测试动作'),
    createElement('input', { 'aria-label': '预览内输入', defaultValue: '保留的草稿' }));
  }
  const root = createRoot(target);
  let mounted = true;
  async function render(properties: PlaybackProperties = {}) {
    await act(async () => { root.render(createElement(Host, properties)); });
  }
  async function unmount() {
    if (!mounted) return;
    mounted = false;
    await act(async () => { root.unmount(); });
  }
  unit.after(async () => {
    try { await unmount(); }
    finally {
      parser.dispose(); browser.window.close();
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });
  function surface() {
    const result = target.querySelector<HTMLElement>('[data-preview-host]'); assert.ok(result); return result;
  }
  function frame() { return { phase: Number(surface().getAttribute('data-phase')), playing: surface().getAttribute('data-playing') === 'true' }; }
  async function advance(milliseconds: number) {
    const end = now + milliseconds;
    while (true) {
      const next = [...scheduled.values()].filter((item) => item.due <= end).sort((left, right) => left.due - right.due || left.id - right.id)[0];
      if (!next) break;
      scheduled.delete(next.id); now = next.due;
      await act(async () => { next.run(); });
    }
    now = end;
  }
  async function pointer(enter: boolean, pointerType = 'mouse') {
    const event = new w.MouseEvent(enter ? 'pointerover' : 'pointerout', { bubbles: true, relatedTarget: enter ? null : outside });
    Object.defineProperty(event, 'pointerType', { value: pointerType });
    await act(async () => { surface().dispatchEvent(event); });
  }
  return {
    target, outside, render, unmount, surface, frame, advance, pointer, observers,
    pending: () => [...scheduled.values()], scheduledCount: () => sequence,
    writes: () => writes, network: () => network,
    async fireLate(callbacks: readonly Scheduled[]) { await act(async () => { for (const item of callbacks) item.run(); }); },
    async hide(value: boolean) { await act(async () => { hidden = value; w.document.dispatchEvent(new w.Event('visibilitychange')); }); },
    async reduce(value: boolean) { await act(async () => { reduced = value; for (const listener of [...mediaListeners]) listener(); }); },
    async intersect(visible: boolean) {
      const observer = [...observers].reverse().find((item) => !item.disconnected); assert.ok(observer);
      await act(async () => { observer.deliver(surface(), visible); });
    },
    listenerCount: () => mediaListeners.size + visibilityListeners.size + observers.reduce((count, observer) => count + observer.targets.size, 0),
  };
}
