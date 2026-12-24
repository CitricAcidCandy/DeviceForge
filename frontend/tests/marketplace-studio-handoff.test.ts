import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, useState } from 'react';
import { JSDOM } from 'jsdom';
import type { MarketplaceEntry } from '../plugins/marketplace/src/model/index.ts';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

const resource: MarketplaceEntry = {
  metadata_version: 1, id: 'handoff_device', name: '封面接续插件', kind: 'plugin', version: '2.0.0',
  summary: '验证同资源封面的进入与返回。', description: '所有资源资料与动作均由当前测试明确提供。',
  keywords: [], categories: ['function'], applies_to: ['deviceforge'], supports_mcp: 'none',
  supports_agent: false, restart_policy: 'none', platforms: [], architectures: [],
  details: { plugin_kind: 'browser' }, resource_id: 'a'.repeat(64),
  source: 'https://handoff-market.example.test', sourceName: '接续测试来源',
};
interface ContextRecord { scope: Element; reverted: number; }
interface TweenRecord {
  context: ContextRecord;
  targets: readonly Element[];
  from: Record<string, unknown>;
  to: Record<string, unknown>;
}
interface Rectangle { x: number; y: number; width: number; height: number; }

async function fixture(unit: TestContext, options: { reduced?: boolean; media?: boolean; compact?: boolean } = {}) {
  const parser = registerCompositionStartupImports();
  assert.deepEqual(parser.diagnostics, []);
  const browser = new JSDOM('<!doctype html><html><body><main></main><button id="outside">其他工作区</button></body></html>', {
    url: 'http://127.0.0.1:7031/#/marketplace', pretendToBeVisual: true,
  });
  const w = browser.window;
  let reduced = options.reduced ?? false, documentHidden = false;
  const mediaListeners = new Set<() => void>();
  const query = {
    media: '(prefers-reduced-motion: reduce)', get matches() { return reduced; },
    addEventListener(_type: string, listener: () => void) { mediaListeners.add(listener); },
    removeEventListener(_type: string, listener: () => void) { mediaListeners.delete(listener); },
  };
  Object.defineProperty(w, 'matchMedia', { configurable: true, value: options.media === false ? undefined : () => query });
  Object.defineProperty(w.document, 'hidden', { configurable: true, get: () => documentHidden });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: w, document: w.document, navigator: w.navigator, HTMLElement: w.HTMLElement,
    Element: w.Element, Node: w.Node, DOMRect: w.DOMRect,
    getComputedStyle: w.getComputedStyle.bind(w),
    requestAnimationFrame: w.requestAnimationFrame.bind(w), cancelAnimationFrame: w.cancelAnimationFrame.bind(w),
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const rectangles: Record<'catalogue' | 'inspector', Rectangle> = {
    catalogue: { x: 90, y: 120, width: 280, height: 175 },
    inspector: { x: 420, y: 180, width: 520, height: 325 },
  };
  const geometry: { directoryClip: Rectangle | null; obstacle: Rectangle | null } = { directoryClip: null, obstacle: null };
  unit.mock.method(w.Element.prototype, 'getBoundingClientRect', function (this: Element) {
    const bounds = this.hasAttribute('data-handoff-directory') ? geometry.directoryClip
      : this.hasAttribute('data-cover-obstacle') ? geometry.obstacle : null;
    if (bounds) return new w.DOMRect(bounds.x, bounds.y, bounds.width, bounds.height);
    const cover = this.closest('[data-studio-cover]');
    const rectangle = rectangles[cover?.getAttribute('data-cover-usage') === 'inspector' ? 'inspector' : 'catalogue'];
    if (this.hasAttribute('data-studio-cover')) return new w.DOMRect(rectangle.x, rectangle.y, rectangle.width, rectangle.height);
    if (this.hasAttribute('data-cover-icon')) return new w.DOMRect(rectangle.x + 20, rectangle.y + rectangle.height - 60, 40, 40);
    if (this.hasAttribute('data-cover-label')) return new w.DOMRect(rectangle.x + 20, rectangle.y + 20, 80, 24);
    return new w.DOMRect(0, 0, 0, 0);
  });
  const windowListeners = new Set<{ type: string; listener: EventListenerOrEventListenerObject; capture: boolean }>();
  const addWindowListener = w.addEventListener.bind(w), removeWindowListener = w.removeEventListener.bind(w);
  unit.mock.method(w, 'addEventListener', (type: string, listener: EventListenerOrEventListenerObject, settings?: boolean | AddEventListenerOptions) => {
    if (type === 'resize' || type === 'scroll') windowListeners.add({ type, listener, capture: typeof settings === 'boolean' ? settings : settings?.capture ?? false });
    addWindowListener(type, listener, settings);
  });
  unit.mock.method(w, 'removeEventListener', (type: string, listener: EventListenerOrEventListenerObject, settings?: boolean | EventListenerOptions) => {
    const capture = typeof settings === 'boolean' ? settings : settings?.capture ?? false;
    for (const record of windowListeners) if (record.type === type && record.listener === listener && record.capture === capture) windowListeners.delete(record);
    removeWindowListener(type, listener, settings);
  });
  const visibilityListeners = new Set<EventListenerOrEventListenerObject>();
  const addDocumentListener = w.document.addEventListener.bind(w.document);
  const removeDocumentListener = w.document.removeEventListener.bind(w.document);
  unit.mock.method(w.document, 'addEventListener', (type: string, listener: EventListenerOrEventListenerObject, settings?: boolean | AddEventListenerOptions) => {
    if (type === 'visibilitychange') visibilityListeners.add(listener);
    addDocumentListener(type, listener, settings);
  });
  unit.mock.method(w.document, 'removeEventListener', (type: string, listener: EventListenerOrEventListenerObject, settings?: boolean | EventListenerOptions) => {
    if (type === 'visibilitychange') visibilityListeners.delete(listener);
    removeDocumentListener(type, listener, settings);
  });
  const { gsap } = await import('gsap');
  const contexts: ContextRecord[] = [], tweens: TweenRecord[] = [];
  const visualWrites: { target: Element; property: string; value: unknown }[] = [];
  let currentContext: ContextRecord | null = null;
  unit.mock.method(gsap, 'context', (callback: () => void, scope: Element) => {
    const context: ContextRecord = { scope, reverted: 0 };
    contexts.push(context); currentContext = context;
    try { callback(); } finally { currentContext = null; }
    return { revert() { context.reverted++; } };
  });
  unit.mock.method(gsap, 'fromTo', (target: Element | Element[], from: Record<string, unknown>, to: Record<string, unknown>) => {
    assert.ok(currentContext, '接续动画只能由本次组件作用域持有');
    tweens.push({ context: currentContext, targets: Array.isArray(target) ? target : [target], from, to });
    return {};
  });
  unit.mock.method(gsap, 'quickSetter', (target: Element, property: string) => (value: unknown) => {
    visualWrites.push({ target, property, value });
  });
  unit.mock.method(gsap, 'getProperty', (target: Element, property: string) => {
    const tween = [...tweens].reverse().find((item) => item.targets.includes(target));
    const value = tween?.from[property];
    return typeof value === 'number' ? value : property === 'scaleX' || property === 'scaleY' ? 1 : 0;
  });
  let network = 0, installs = 0;
  unit.mock.method(globalThis, 'fetch', async () => { network++; throw new Error('封面接续单元禁止真实网络'); });
  const { installPublicUi } = await import('../src/app/public-ui.ts');
  const removeUi = installPublicUi();
  const { createRoot } = await import('react-dom/client');
  const { StudioCoverTransition, useStudioCoverOrigin } = await import('../plugins/marketplace/src/workbench/studio/cover-transition.tsx');
  const { StudioPreview } = await import('../plugins/marketplace/src/workbench/studio/preview.tsx');
  interface ViewProps { active?: boolean; catalogueEntry?: MarketplaceEntry; inspectorEntry?: MarketplaceEntry; }
  function Content({ active, inspecting, catalogueEntry, inspectorEntry, inspect }: {
    active: boolean; inspecting: boolean; catalogueEntry: MarketplaceEntry; inspectorEntry: MarketplaceEntry;
    inspect(value: boolean): void;
  }) {
    const capture = useStudioCoverOrigin();
    return createElement('div', { hidden: !active },
      createElement('div', { 'data-handoff-directory': true, hidden: inspecting, inert: inspecting },
        createElement('button', {
          type: 'button', 'aria-label': `打开 ${catalogueEntry.name} 详情`,
          onClick: (event: { currentTarget: HTMLButtonElement }) => {
            capture(event.currentTarget.querySelector<HTMLElement>('[data-studio-cover]')); inspect(true);
          },
        }, createElement(StudioPreview, { entry: catalogueEntry, usage: 'catalogue', compact: options.compact ?? false }))),
      active && inspecting ? createElement('section', { 'aria-label': `${inspectorEntry.name} 详情` },
        createElement(StudioPreview, { entry: inspectorEntry, usage: 'inspector' }),
        createElement('h1', { 'data-handoff-heading': true }, inspectorEntry.name),
        createElement('button', { type: 'button', 'data-cover-obstacle': true, onClick: () => { installs++; } }, '确认安装'),
        createElement('button', {
          type: 'button', 'aria-label': '返回市场目录',
          onClick: (event: { currentTarget: HTMLButtonElement }) => {
            capture(event.currentTarget.closest('section')?.querySelector<HTMLElement>('[data-studio-cover]') ?? null); inspect(false);
          },
        }, '返回目录')) : null);
  }
  function Workbench({ active = true, catalogueEntry = resource, inspectorEntry = resource }: ViewProps) {
    const [inspecting, inspect] = useState(false);
    return createElement(StudioCoverTransition, {
      active, inspecting,
      children: createElement(Content, { active, inspecting, catalogueEntry, inspectorEntry, inspect }),
    });
  }
  const main = w.document.querySelector('main'); assert.ok(main);
  const target = main;
  const root = createRoot(target);
  let mounted = true;
  async function render(properties: ViewProps = {}) { await act(async () => { root.render(createElement(Workbench, properties)); }); }
  async function unmount() {
    if (!mounted) return;
    mounted = false;
    await act(async () => { root.unmount(); });
  }
  unit.after(async () => {
    try { await unmount(); await removeUi(); }
    finally {
      parser.dispose(); browser.window.close();
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });
  function button(label: string) {
    const result = [...target.querySelectorAll<HTMLButtonElement>('button')]
      .find((item) => (item.getAttribute('aria-label') ?? item.textContent?.trim()) === label);
    assert.ok(result, `缺少封面接续操作：${label}`); return result;
  }
  function cover(usage: 'catalogue' | 'inspector') {
    const result = target.querySelector<HTMLElement>(`[data-studio-cover][data-cover-usage="${usage}"]`);
    assert.ok(result); return result;
  }
  async function click(label: string) {
    const result = button(label);
    assert.equal(result.disabled, false);
    assert.equal(result.closest('[hidden],[inert]'), null, '动作从当前真实输入层级发起');
    await act(async () => { result.focus(); result.click(); });
  }
  return {
    target, contexts, tweens, visualWrites, rectangles, geometry, render, cover, button, click, unmount,
    installs: () => installs, network: () => network,
    listenerCount: () => windowListeners.size + mediaListeners.size + visibilityListeners.size,
    clipDirectory(rectangle: Rectangle) {
      geometry.directoryClip = rectangle;
      const directory = target.querySelector<HTMLElement>('[data-handoff-directory]'); assert.ok(directory);
      directory.style.overflow = 'hidden';
    },
    async reduce(value: boolean) {
      await act(async () => { reduced = value; for (const listener of [...mediaListeners]) listener(); });
    },
    async documentHidden(value: boolean) {
      await act(async () => { documentHidden = value; w.document.dispatchEvent(new w.Event('visibilitychange')); });
    },
    async interrupt(type: 'scroll' | 'resize') {
      await act(async () => { cover('inspector').dispatchEvent(new w.Event(type, { bubbles: type === 'resize' })); });
    },
  };
}

test('同资源封面以真实几何进入详情再返回原目录，业务按钮不等待动画也不被完成回调触发', async (unit) => {
  const state = await fixture(unit);
  state.rectangles.catalogue = { x: 90, y: 120, width: 313, height: 166 };
  state.rectangles.inspector = { x: 420, y: 180, width: 313, height: 166 };
  await state.render();
  const origin = state.button(`打开 ${resource.name} 详情`);
  const catalogueCover = state.cover('catalogue');
  await state.click(`打开 ${resource.name} 详情`);
  const detailCover = state.cover('inspector');
  const entering = state.tweens.find((tween) => tween.targets.includes(detailCover)); assert.ok(entering);
  assert.equal(entering.from.x, state.rectangles.catalogue.x - state.rectangles.inspector.x);
  assert.equal(entering.from.y, state.rectangles.catalogue.y - state.rectangles.inspector.y);
  assert.equal(entering.from.scaleX, state.rectangles.catalogue.width / state.rectangles.inspector.width);
  assert.equal(entering.from.scaleY, state.rectangles.catalogue.height / state.rectangles.inspector.height);
  assert.equal(catalogueCover.getAttribute('data-studio-cover-key'), detailCover.getAttribute('data-studio-cover-key'));
  assert.equal(detailCover.getAttribute('data-cover-framing'), 'feature');
  assert.equal(detailCover.querySelector('[data-cover-icon]'), null, '主体使用功能预览，不放大首字Avatar');
  assert.equal(entering.to.duration, 0.32, '功能主体以320ms连续接手');
  const heading = state.target.querySelector('[data-handoff-heading]'); assert.ok(heading);
  assert.equal(heading.textContent, resource.name);
  assert.equal(state.tweens.some((tween) => tween.targets.includes(heading)), false, '完整名称保持独立排版，不放入头像形变');
  assert.equal(state.installs(), 0);
  for (const tween of state.tweens) if (typeof tween.to.onUpdate === 'function') tween.to.onUpdate();
  assert.equal(state.visualWrites.length, 0, '功能主体保持完整取景，不额外修改标题字形');
  assert.equal(state.installs(), 0, '视觉更新回调不提交业务');
  await state.click('确认安装');
  assert.equal(state.installs(), 1, '真实输入不等待GSAP完成回调');
  await state.click('返回市场目录');
  const returning = state.tweens.find((tween) => tween.targets.includes(catalogueCover)); assert.ok(returning);
  assert.equal(returning.from.x, state.rectangles.inspector.x - state.rectangles.catalogue.x);
  assert.equal(returning.from.scaleX, state.rectangles.inspector.width / state.rectangles.catalogue.width);
  assert.equal(state.button(`打开 ${resource.name} 详情`) === origin, true, '返回保留原目录按钮DOM');
  assert.equal(origin.isConnected, true);
  assert.equal(origin.closest('[hidden],[inert]'), null);
  assert.ok(state.tweens.every((tween) => !('onComplete' in tween.to)), '动画结束不承担业务提交或内容解锁');
  assert.equal(state.installs(), 1);
  await state.unmount();
  assert.ok(state.contexts.every((context) => context.reverted === 1));
  assert.equal(state.listenerCount(), 0);
  assert.equal(state.network(), 0);
});

test('已安装的功能缩略位不放大为主预览，确认即时可用并返回原卡槽', async (unit) => {
  const state = await fixture(unit, { compact: true });
  state.rectangles.catalogue = { x: 90, y: 120, width: 313, height: 166 };
  state.rectangles.inspector = { x: 420, y: 180, width: 128, height: 68 };
  await state.render();
  const origin = state.button(`打开 ${resource.name} 详情`);
  const catalogueCover = state.cover('catalogue');
  const slot = origin.parentElement; assert.ok(slot);
  const identity = catalogueCover.getAttribute('data-studio-cover-key'); assert.ok(identity);
  await state.click(`打开 ${resource.name} 详情`);
  const detailCover = state.cover('inspector');
  assert.equal(detailCover.getAttribute('data-studio-cover-key'), identity);
  assert.equal(detailCover.closest('[hidden],[inert]'), null);
  // 缩略位不承担主体连续交接；受控几何只验证该分支，不代替真实视觉验收。
  assert.equal(state.contexts.length, 0, '不同观看方式不创建封面动画作用域');
  assert.equal(state.tweens.length, 0, '直接呈现完整轮廓，不以零时长动画代替静态接手');
  assert.equal(state.installs(), 0, '进入详情不自动安装');
  const confirm = state.button('确认安装');
  assert.equal(confirm.isConnected, true);
  assert.equal(confirm.disabled, false);
  assert.equal(confirm.closest('[hidden],[inert]'), null);
  await state.click('确认安装');
  assert.equal(state.installs(), 1, '只有显式点击确认才提交一次本地业务回调');
  await state.click('返回市场目录');
  assert.equal(state.contexts.length, 0, '返回不同取景的原目录也直接静态接手');
  assert.equal(state.tweens.length, 0);
  assert.equal(state.cover('catalogue') === catalogueCover, true);
  assert.equal(catalogueCover.getAttribute('data-studio-cover-key'), identity);
  assert.equal(state.button(`打开 ${resource.name} 详情`) === origin, true);
  assert.equal(origin.parentElement === slot, true);
  assert.equal(origin.isConnected, true);
  assert.equal(origin.closest('[hidden],[inert]'), null);
  assert.equal(detailCover.isConnected, false);
  assert.equal(state.installs(), 1, '返回原卡槽不额外提交安装');
  assert.equal(state.network(), 0);
  await state.unmount();
  assert.equal(state.listenerCount(), 0);
});

test('展开未停稳时返回从当前可见封面接回原卡槽，独立标题不参与非等比动画', async (unit) => {
  const state = await fixture(unit);
  state.rectangles.catalogue = { x: 90, y: 120, width: 320, height: 200 };
  const finalRectangle = { x: 420, y: 180, width: 520, height: 325 };
  state.rectangles.inspector = finalRectangle;
  await state.render();
  const origin = state.button(`打开 ${resource.name} 详情`);
  const catalogueCover = state.cover('catalogue');
  const directory = origin.closest('[data-handoff-directory]'); assert.ok(directory);
  const identity = catalogueCover.getAttribute('data-studio-cover-key'); assert.ok(identity);
  await state.click(`打开 ${resource.name} 详情`);
  const detailCover = state.cover('inspector');
  const heading = state.target.querySelector<HTMLElement>('[data-handoff-heading]'); assert.ok(heading);
  assert.equal(heading.tagName, 'H1');
  assert.equal(heading.textContent, resource.name);
  assert.equal(detailCover.contains(heading), false, '名称作为独立内容保留，不成为封面形变的一部分');
  assert.equal(detailCover.getAttribute('data-studio-cover-key'), identity);
  assert.ok(state.tweens.some((tween) => tween.targets.includes(detailCover)));
  // 受控矩形代表用户此刻看到的中间位置；GSAP替身只核实重新测量与接回关系，不是浏览器逐帧运动证据。
  const visibleRectangle = { x: 240, y: 154, width: 416, height: 260 };
  state.rectangles.inspector = visibleRectangle;
  await state.click('返回市场目录');
  const returning = state.tweens.find((tween) => tween.targets.includes(catalogueCover)); assert.ok(returning);
  assert.equal(returning.from.x, visibleRectangle.x - state.rectangles.catalogue.x);
  assert.equal(returning.from.y, visibleRectangle.y - state.rectangles.catalogue.y);
  assert.equal(returning.from.scaleX, visibleRectangle.width / state.rectangles.catalogue.width);
  assert.equal(returning.from.scaleY, visibleRectangle.height / state.rectangles.catalogue.height);
  assert.notEqual(returning.from.x, finalRectangle.x - state.rectangles.catalogue.x, '返回不能先跳到完整详情终点');
  assert.notEqual(returning.from.scaleX, finalRectangle.width / state.rectangles.catalogue.width);
  assert.equal(state.cover('catalogue') === catalogueCover, true);
  assert.equal(state.cover('catalogue').getAttribute('data-studio-cover-key'), identity);
  assert.equal(state.button(`打开 ${resource.name} 详情`) === origin, true);
  assert.equal(origin.closest('[data-handoff-directory]') === directory, true);
  assert.equal(origin.closest('[hidden],[inert]'), null);
  assert.ok(state.tweens.every((tween) => tween.targets.every((target) => !target.contains(heading))),
    '独立标题及其容器都不参与封面缩放动画');
  assert.equal(state.installs(), 0, '展开、快速返回与动画替换均不提交安装');
  assert.equal(state.network(), 0);
  await state.unmount();
  assert.ok(state.contexts.every((context) => context.reverted === 1));
  assert.equal(state.listenerCount(), 0);
});

test('来源、资源标识或目标版本不一致时直接显示详情，不借用相似封面执行接续', async (unit) => {
  const state = await fixture(unit);
  for (const inspectorEntry of [
    { ...resource, source: 'https://other-market.example.test' },
    { ...resource, id: 'handoff_other' },
    { ...resource, version: '3.0.0' },
  ]) {
    await state.render({ inspectorEntry });
    await state.click(`打开 ${resource.name} 详情`);
    assert.ok(state.cover('inspector'));
    assert.equal(state.contexts.length, 0, '完整身份不匹配时采用静态呈现');
    await state.click('确认安装');
    await state.click('返回市场目录');
    assert.equal(state.contexts.length, 0, '返回也不能接到来源或版本不同的目录封面');
  }
  assert.equal(state.installs(), 3);
  await state.unmount();
  assert.equal(state.listenerCount(), 0);
  assert.equal(state.network(), 0);
});

test('返回时目录已更新为另一发行版本，保持真实目录输入并静态回到新封面', async (unit) => {
  const state = await fixture(unit);
  await state.render();
  const origin = state.button(`打开 ${resource.name} 详情`);
  await state.click(`打开 ${resource.name} 详情`);
  const changed = { ...resource, version: '3.0.0', resource_id: 'b'.repeat(64) };
  await state.render({ catalogueEntry: changed });
  const catalogueCover = state.cover('catalogue');
  await state.click('返回市场目录');
  assert.equal(state.tweens.some((tween) => tween.targets.includes(catalogueCover)), false,
    '旧详情只能回接同身份真实封面，不能形变成新版本');
  assert.equal(state.button(`打开 ${resource.name} 详情`) === origin, true);
  assert.equal(origin.isConnected, true);
  assert.equal(origin.closest('[hidden],[inert]'), null);
  assert.equal(state.installs(), 0);
  await state.unmount();
  assert.ok(state.contexts.every((context) => context.reverted === 1));
  assert.equal(state.listenerCount(), 0);
});

test('动态减少运动与工作区隐藏撤销在途接续，恢复后不重播旧几何或阻断输入', async (unit) => {
  const state = await fixture(unit);
  await state.render();
  await state.click(`打开 ${resource.name} 详情`);
  assert.ok(state.contexts.length > 0);
  await state.reduce(true);
  assert.ok(state.contexts.every((context) => context.reverted === 1));
  const reducedContexts = state.contexts.length;
  await state.click('确认安装');
  await state.click('返回市场目录');
  assert.equal(state.contexts.length, reducedContexts);
  await state.reduce(false);
  await state.click(`打开 ${resource.name} 详情`);
  assert.ok(state.contexts.length > reducedContexts, '新的明确选择可以发起新的接续');
  await state.render({ active: false });
  assert.ok(state.contexts.every((context) => context.reverted === 1));
  const beforeResume = state.contexts.length;
  await state.render();
  assert.equal(state.contexts.length, beforeResume, '显示恢复不消费已取消的旧几何');
  await state.click('确认安装');
  assert.equal(state.installs(), 2);
  await state.click('返回市场目录');
  const beforeDocumentEntry = state.contexts.length;
  await state.click(`打开 ${resource.name} 详情`);
  assert.ok(state.contexts.length > beforeDocumentEntry, '页面隐藏场景先形成新的在途接续');
  const currentCover = state.cover('inspector');
  const beforeDocumentResume = state.contexts.length;
  await state.documentHidden(true);
  assert.ok(state.contexts.every((context) => context.reverted === 1), '真实visibilitychange立即撤销在途GSAP作用域');
  await state.documentHidden(true);
  assert.ok(state.contexts.every((context) => context.reverted === 1), '重复隐藏不重复撤销同一作用域');
  assert.equal(state.installs(), 2, '页面生命周期不会代替用户确认安装');
  await state.documentHidden(false);
  await state.render();
  assert.equal(state.contexts.length, beforeDocumentResume, '页面恢复与普通重绘不消费已撤销的旧几何');
  assert.equal(state.cover('inspector') === currentCover, true);
  assert.equal(state.button('确认安装').disabled, false, '撤销动画不锁住真实输入');
  await state.click('确认安装');
  assert.equal(state.installs(), 3, '恢复后只有真实确认输入才再次提交');
  await state.unmount();
  assert.ok(state.contexts.every((context) => context.reverted === 1));
  assert.equal(state.listenerCount(), 0);
  assert.equal(state.target.childElementCount, 0);
  assert.equal(state.network(), 0);
});

for (const event of ['resize', 'scroll'] as const) {
  test(`${event === 'resize' ? '窗口尺寸变化' : '捕获到内部滚动'}取消过期封面几何，不依赖动画结束释放按钮`, async (unit) => {
    const state = await fixture(unit);
    await state.render();
    await state.click(`打开 ${resource.name} 详情`);
    assert.ok(state.contexts.length > 0);
    await state.interrupt(event);
    assert.ok(state.contexts.every((context) => context.reverted === 1));
    await state.interrupt(event);
    assert.ok(state.contexts.every((context) => context.reverted === 1), '重复布局变化不会重复撤销同一作用域');
    await state.click('确认安装');
    assert.equal(state.installs(), 1);
    await state.unmount();
    assert.equal(state.listenerCount(), 0);
    assert.equal(state.network(), 0);
  });
}

for (const scenario of [
  { name: '用户初始要求减少运动', reduced: true, media: true },
  { name: '运行环境没有媒体查询', reduced: false, media: false },
]) {
  test(`${scenario.name}时同资源直接进入和返回，内容与业务输入始终完整`, async (unit) => {
    const state = await fixture(unit, scenario);
    await state.render();
    const origin = state.button(`打开 ${resource.name} 详情`);
    await state.click(`打开 ${resource.name} 详情`);
    assert.ok(state.cover('inspector'));
    assert.equal(state.contexts.length, 0);
    await state.click('确认安装');
    await state.click('返回市场目录');
    assert.equal(state.contexts.length, 0);
    assert.equal(state.button(`打开 ${resource.name} 详情`) === origin, true);
    assert.equal(origin.isConnected, true);
    assert.equal(state.installs(), 1);
    await state.unmount();
    assert.equal(state.listenerCount(), 0);
    assert.equal(state.network(), 0);
  });
}

test('没有有效完整视口几何时静态进入详情，不把零面积或裁切封面扩成全图', async (unit) => {
  const state = await fixture(unit);
  for (const rectangle of [
    { x: 90, y: 120, width: 0, height: 166 },
    { x: -30, y: 120, width: 280, height: 166 },
  ]) {
    state.rectangles.catalogue = rectangle;
    await state.render();
    await state.click(`打开 ${resource.name} 详情`);
    assert.ok(state.cover('inspector'));
    assert.equal(state.contexts.length, 0);
    await state.click('返回市场目录');
    assert.equal(state.contexts.length, 0);
  }
  assert.equal(state.installs(), 0);
  await state.unmount();
  assert.equal(state.listenerCount(), 0);
});

test('返回路径超出目录裁切祖先时直接显示原卡，不让封面途中被截断', async (unit) => {
  const state = await fixture(unit);
  state.rectangles.catalogue = { x: 90, y: 340, width: 280, height: 175 };
  state.rectangles.inspector = { x: 620, y: 160, width: 320, height: 200 };
  await state.render();
  state.clipDirectory({ x: 0, y: 300, width: 1024, height: 468 });
  const origin = state.button(`打开 ${resource.name} 详情`);
  const catalogueCover = state.cover('catalogue');
  await state.click(`打开 ${resource.name} 详情`);
  assert.ok(state.contexts.length > 0, '进入详情的目标没有这层裁切，允许本次接续');
  const enteringCount = state.contexts.length;
  await state.click('返回市场目录');
  assert.equal(state.contexts.length, enteringCount, '原卡虽可见，整段返回路径超出目录裁切时仍必须静态呈现');
  assert.equal(state.tweens.some((tween) => tween.targets.includes(catalogueCover)), false);
  assert.equal(state.button(`打开 ${resource.name} 详情`) === origin, true);
  assert.equal(origin.isConnected, true);
  assert.equal(origin.closest('[hidden],[inert]'), null);
  assert.equal(state.installs(), 0);
  await state.unmount();
  assert.ok(state.contexts.every((context) => context.reverted === 1));
  assert.equal(state.listenerCount(), 0);
  assert.equal(state.network(), 0);
});

test('接续路径经过真实操作矩形时静态呈现，保留确认操作的可见性与即时输入', async (unit) => {
  const state = await fixture(unit);
  state.rectangles.catalogue = { x: 90, y: 120, width: 280, height: 175 };
  state.rectangles.inspector = { x: 620, y: 380, width: 320, height: 200 };
  state.geometry.obstacle = { x: 430, y: 280, width: 120, height: 40 };
  await state.render();
  await state.click(`打开 ${resource.name} 详情`);
  assert.equal(state.contexts.length, 0, '起终点之间的操作区属于接续避让范围');
  const confirm = state.button('确认安装');
  assert.equal(confirm.hasAttribute('data-cover-obstacle'), true);
  assert.equal(confirm.isConnected, true);
  assert.equal(confirm.closest('[hidden],[inert]'), null);
  const view = confirm.ownerDocument.defaultView; assert.ok(view);
  const style = view.getComputedStyle(confirm);
  assert.notEqual(style.display, 'none');
  assert.notEqual(style.visibility, 'hidden');
  assert.notEqual(style.opacity, '0', '不能通过隐藏业务操作来腾出动画路径');
  assert.equal(state.installs(), 0);
  await state.click('确认安装');
  assert.equal(state.installs(), 1);
  await state.unmount();
  assert.equal(state.listenerCount(), 0);
  assert.equal(state.network(), 0);
});

test('交接时身份不匹配的测量在本轮布局结束即丢弃，晚到同身份资料不重用旧起点', async (unit) => {
  const state = await fixture(unit);
  await state.render({ inspectorEntry: { ...resource, version: '3.0.0' } });
  await state.click(`打开 ${resource.name} 详情`);
  assert.equal(state.contexts.length, 0);
  await state.render({ inspectorEntry: resource });
  assert.equal(state.cover('inspector').getAttribute('data-studio-cover-key'), state.cover('catalogue').getAttribute('data-studio-cover-key'));
  assert.equal(state.contexts.length, 0, '资料补齐后不能消费上一轮已经不匹配的目录快照');
  assert.equal(state.installs(), 0);
  await state.click('确认安装');
  assert.equal(state.installs(), 1, '采用静态结果后业务输入照常可用');
  await state.unmount();
  assert.equal(state.listenerCount(), 0);
  assert.equal(state.network(), 0);
});
