import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

interface ContextRecord {
  scope: Element;
  reverted: number;
}
interface TweenRecord {
  context: ContextRecord;
  target: unknown;
  from: Record<string, unknown>;
  to: Record<string, unknown>;
}

async function fixture(unit: TestContext, options: { reduced?: boolean; media?: boolean } = {}) {
  const parser = registerCompositionStartupImports();
  assert.deepEqual(parser.diagnostics, []);
  const browser = new JSDOM('<!doctype html><html><body><main></main></body></html>', {
    url: 'http://127.0.0.1:7031/#/marketplace', pretendToBeVisual: true,
  });
  const w = browser.window;
  let reduced = options.reduced ?? false;
  const listeners = new Set<() => void>();
  const media = {
    media: '(prefers-reduced-motion: reduce)',
    get matches() { return reduced; },
    addEventListener(_type: string, listener: () => void) { listeners.add(listener); },
    removeEventListener(_type: string, listener: () => void) { listeners.delete(listener); },
  };
  Object.defineProperty(w, 'matchMedia', {
    configurable: true,
    value: options.media === false ? undefined : () => media,
  });
  Object.defineProperty(w, 'IntersectionObserver', { configurable: true, value: undefined });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: w, document: w.document, navigator: w.navigator,
    HTMLElement: w.HTMLElement, Element: w.Element, Node: w.Node,
    IntersectionObserver: undefined,
    requestAnimationFrame: w.requestAnimationFrame.bind(w),
    cancelAnimationFrame: w.cancelAnimationFrame.bind(w), IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const { gsap } = await import('gsap');
  const contexts: ContextRecord[] = [], tweens: TweenRecord[] = [];
  let current: ContextRecord | null = null;
  unit.mock.method(gsap, 'context', (callback: () => void, scope: Element) => {
    const record: ContextRecord = { scope, reverted: 0 };
    contexts.push(record);
    current = record;
    try { callback(); } finally { current = null; }
    return { revert() { record.reverted++; } };
  });
  unit.mock.method(gsap, 'fromTo', (target: unknown, from: Record<string, unknown>, to: Record<string, unknown>) => {
    assert.ok(current, '动画必须创建在组件作用域内');
    tweens.push({ context: current, target, from, to });
    return {};
  });
  let network = 0;
  unit.mock.method(globalThis, 'fetch', async () => { network++; throw new Error('市场动画单元禁止真实网络'); });
  const { createRoot } = await import('react-dom/client');
  const { AnimatedContent } = await import('../plugins/marketplace/src/workbench/studio/react-bits/animated-content.tsx');
  const main = w.document.querySelector('main'); assert.ok(main);
  const target = main;
  const root = createRoot(target);
  let mounted = true, actions = 0;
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
  async function render(properties: { active?: boolean; animationKey?: string; direction?: 'vertical' | 'horizontal'; stagger?: number; replayOnResume?: boolean } = {}) {
    await act(async () => { root.render(createElement(AnimatedContent, {
      ...properties,
      children: createElement('button', { type: 'button', onClick: () => { actions++; } }, '打开真实插件详情'),
    })); });
  }
  function content() {
    const button = target.querySelector('button'); assert.ok(button);
    assert.equal(button.disabled, false);
    assert.equal(button.closest('[hidden],[inert]'), null);
    for (let element: Element | null = button; element && target.contains(element); element = element.parentElement) {
      const style = w.getComputedStyle(element);
      assert.notEqual(style.display, 'none');
      assert.notEqual(style.visibility, 'hidden');
      assert.notEqual(style.opacity, '0');
    }
    return button;
  }
  return {
    target, contexts, tweens, render, content, unmount, actions: () => actions, network: () => network,
    listenerCount: () => listeners.size,
    async click() { await act(async () => { content().click(); }); },
    async reduce(value: boolean) {
      await act(async () => { reduced = value; for (const listener of [...listeners]) listener(); });
    },
  };
}

test('快速更换动画目标与隐藏时撤销旧作用域，按钮不等待动画完成且不重放业务动作', async (unit) => {
  const state = await fixture(unit);
  await state.render({ active: false, animationKey: '资源甲' });
  const button = state.content();
  assert.equal(state.contexts.length, 0);
  await state.click();
  assert.equal(state.actions(), 1, '未创建动画时内容也已可操作');
  await state.render({ animationKey: '资源甲' });
  assert.equal(state.contexts.length, 1);
  assert.equal(state.contexts[0]?.scope.contains(button), true);
  assert.equal(state.content() === button, true);
  await state.render({ animationKey: '资源乙' });
  assert.equal(state.contexts[0]?.reverted, 1, '目标改变立即取消上一动画');
  await state.render({ animationKey: '资源丙', direction: 'horizontal' });
  assert.equal(state.contexts[1]?.reverted, 1);
  assert.equal(state.contexts[2]?.reverted, 0);
  assert.equal(state.content() === button, true, '动画目标变化不重建真实业务按钮');
  assert.equal(state.actions(), 1, '启动和替换动画都不能自动触发业务');
  assert.ok(state.tweens.length > 0);
  assert.ok(state.tweens.every((tween) => !('onComplete' in tween.to)), '业务准入不绑定动画完成回调');
  await state.click();
  assert.equal(state.actions(), 2, '未等待任何完成回调即可继续操作');
  await state.render({ active: false, animationKey: '资源丙' });
  assert.ok(state.contexts.every((context) => context.reverted === 1));
  const canceled = state.contexts.length;
  await state.render({ animationKey: '资源丙' });
  assert.equal(state.contexts.length, canceled + 1);
  await state.unmount();
  assert.ok(state.contexts.every((context) => context.reverted === 1), '每个已创建的作用域均只撤销一次');
  assert.equal(state.listenerCount(), 0);
  assert.equal(state.target.childElementCount, 0);
  assert.equal(state.network(), 0);
});

test('工作台减少动态效果和系统偏好分别生效，切换时保留市场输入', async (unit) => {
  const state = await fixture(unit);
  const shell = state.target;
  shell.setAttribute('data-navigation-collapsed', 'false');
  await state.render();
  const button = state.content();
  async function setReduced(value: boolean) {
    await act(async () => {
      shell.classList.toggle('reduce-motion', value);
      window.dispatchEvent(new window.Event('deviceforge:motionchange'));
    });
  }
  await setReduced(true);
  assert.equal(state.contexts[0]?.reverted, 1);
  await state.render({ animationKey: '详情' });
  assert.equal(state.contexts.length, 1);
  await state.reduce(true);
  await setReduced(false);
  assert.equal(state.contexts.length, 1);
  await state.reduce(false);
  assert.equal(state.contexts.length, 2);
  assert.equal(state.content(), button);
});

test('动态启用减少运动会撤销当前动画，保留内容输入并在卸载时解除媒体订阅', async (unit) => {
  const state = await fixture(unit);
  await state.render({ animationKey: '目录' });
  const button = state.content();
  assert.equal(state.contexts.length, 1);
  assert.equal(state.listenerCount(), 1);
  await state.reduce(true);
  assert.equal(state.contexts[0]?.reverted, 1);
  assert.equal(state.content() === button, true);
  await state.click();
  assert.equal(state.actions(), 1);
  await state.render({ animationKey: '详情' });
  assert.equal(state.contexts.length, 1, '减少运动期间目标变化不会偷偷重新开启动画');
  await state.reduce(false);
  assert.equal(state.contexts.length, 2);
  assert.equal(state.actions(), 1);
  await state.unmount();
  assert.ok(state.contexts.every((context) => context.reverted === 1));
  assert.equal(state.listenerCount(), 0);
  assert.equal(state.target.childElementCount, 0);
  assert.equal(state.network(), 0);
});

test('目录禁用恢复重播时同一结果隐藏再显示不建动画，结果改变才入场且保留按钮输入', async (unit) => {
  const state = await fixture(unit);
  const properties = { replayOnResume: false, animationKey: '目录结果甲' };
  await state.render(properties);
  const button = state.content();
  assert.equal(state.contexts.length, 1);
  await state.click();
  assert.equal(state.actions(), 1);
  await state.render({ ...properties, active: false });
  assert.equal(state.contexts[0]?.reverted, 1, '隐藏目录仍须撤销当前动画作用域');
  await state.render(properties);
  assert.equal(state.contexts.length, 1, '同结果恢复不重新创建动画');
  assert.equal(state.content() === button, true, '返回目录保留原操作按钮');
  await state.click();
  assert.equal(state.actions(), 2, '恢复无需等待动画，按钮继续接收输入');
  await state.render({ ...properties, animationKey: '目录结果乙' });
  assert.equal(state.contexts.length, 2, '结果真正改变后创建新的入场作用域');
  assert.equal(state.content() === button, true);
  assert.equal(state.actions(), 2, '新结果入场不触发业务操作');
  await state.click();
  assert.equal(state.actions(), 3);
  await state.unmount();
  assert.ok(state.contexts.every((context) => context.reverted === 1));
  assert.equal(state.listenerCount(), 0);
  assert.equal(state.network(), 0);
});

for (const scenario of [
  { name: '初始减少运动', reduced: true, media: true },
  { name: '缺少媒体查询与可见性观察能力', reduced: false, media: false },
]) {
  test(`${scenario.name}时直接提供完整内容，不创建动画或等待观察回调`, async (unit) => {
    const state = await fixture(unit, scenario);
    await state.render({ animationKey: '资源甲' });
    const button = state.content();
    assert.equal(state.contexts.length, 0);
    assert.equal(state.tweens.length, 0);
    await state.click();
    await state.render({ animationKey: '资源乙' });
    assert.equal(state.content() === button, true);
    assert.equal(state.contexts.length, 0);
    assert.equal(state.actions(), 1);
    await state.unmount();
    assert.equal(state.listenerCount(), 0);
    assert.equal(state.target.childElementCount, 0);
    assert.equal(state.network(), 0);
  });
}
