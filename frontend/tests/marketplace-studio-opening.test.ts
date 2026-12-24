import test from 'node:test';
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

async function fixture(unit: TestContext, reduced = false) {
  const parser = registerCompositionStartupImports();
  assert.deepEqual(parser.diagnostics, []);
  const browser = new JSDOM('<!doctype html><html><body><main></main></body></html>', {
    url: 'http://127.0.0.1:7031/#/marketplace', pretendToBeVisual: true,
  });
  Object.defineProperty(browser.window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      media: query, matches: reduced, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => true,
    }),
  });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: browser.window, document: browser.window.document, navigator: browser.window.navigator,
    HTMLElement: browser.window.HTMLElement, Element: browser.window.Element, Node: browser.window.Node,
    requestAnimationFrame: browser.window.requestAnimationFrame.bind(browser.window),
    cancelAnimationFrame: browser.window.cancelAnimationFrame.bind(browser.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const { createRoot } = await import('react-dom/client');
  const { StudioEntrance } = await import('../plugins/marketplace/src/workbench/studio/opening.tsx');
  const main = browser.window.document.querySelector('main');
  assert.ok(main);
  const target = main;
  const root = createRoot(target);
  unit.after(async () => {
    try { await act(async () => { root.unmount(); }); }
    finally {
      parser.dispose(); browser.window.close();
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });
  let clicks = 0;
  async function render(pending: boolean) {
    await act(async () => {
      root.render(createElement(StudioEntrance, {
        pending,
        children: createElement('button', { type: 'button', onClick: () => { clicks++; } }, '进入工具目录'),
      }));
    });
  }
  const phase = () => target.querySelector('[data-studio-entrance]')?.getAttribute('data-studio-entrance');
  function content() {
    const button = target.querySelector('button');
    assert.ok(button);
    return button;
  }
  return { target, render, phase, content, clicks: () => clicks };
}

test('新市场加载不绘制横穿页签的进度线，目录保持原位且可立即操作', async (unit) => {
  const state = await fixture(unit);
  await state.render(true);
  assert.equal(state.phase(), 'waiting');
  assert.equal(Boolean(state.target.querySelector('[data-studio-loading-line]')), false);
  assert.equal(state.target.querySelector('[data-studio-entrance]')?.getAttribute('aria-busy'), 'true');
  assert.equal((state.target.textContent ?? '').includes('插件工坊'), false);
  const content = state.content();
  await state.render(false);
  assert.equal(state.phase(), 'done');
  assert.equal(state.content(), content);
  await act(async () => { content.click(); });
  assert.equal(state.clicks(), 1);
  assert.equal(state.phase(), 'done');
  assert.equal(Boolean(state.target.querySelector('[data-studio-loading-line]')), false);
  assert.equal(state.target.querySelector('[data-studio-entrance]')?.hasAttribute('aria-busy'), false);
  assert.equal(state.content(), content);
});

test('新市场后续刷新不重播开场或重建目录内容', async (unit) => {
  const state = await fixture(unit);
  await state.render(true);
  await state.render(false);
  const content = state.content();
  await state.render(true);
  assert.equal(state.phase(), 'waiting');
  assert.equal(Boolean(state.target.querySelector('[data-studio-loading-line]')), false);
  assert.equal((state.target.textContent ?? '').includes('插件工坊'), false);
  await state.render(false);
  assert.equal(state.phase(), 'done');
  assert.equal(state.content(), content);
});

test('减少动态时加载结束直接呈现目录，不进入揭幕阶段', async (unit) => {
  const state = await fixture(unit, true);
  await state.render(true);
  await state.render(false);
  assert.equal(state.phase(), 'done');
  assert.equal((state.target.textContent ?? '').includes('插件工坊'), false);
  const content = state.content();
  await act(async () => { content.click(); });
  assert.equal(state.clicks(), 1);
});

test('缓存命中时初始无等待请求，开场也会收敛到目录', async (unit) => {
  const state = await fixture(unit);
  await state.render(false);
  assert.equal(state.phase(), 'done');
  assert.equal((state.target.textContent ?? '').includes('插件工坊'), false);
  await act(async () => { state.content().click(); });
  assert.equal(state.clicks(), 1);
});
