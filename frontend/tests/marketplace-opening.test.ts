import test from 'node:test';
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

async function fixture(unit: TestContext, reduced = false) {
  const parser = registerCompositionStartupImports();
  assert.deepEqual(parser.diagnostics, []);
  const browser = new JSDOM('<!doctype html><html><body><div id="opening"></div></body></html>',
    { url: 'http://127.0.0.1:7031', pretendToBeVisual: true });
  Object.defineProperty(browser.window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: reduced, media: query, onchange: null,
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
  const { MarketplaceOpening } = await import('../plugins/marketplace/src/workbench/showcase/opening.tsx');
  const target = browser.window.document.getElementById('opening');
  assert.ok(target);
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
  let actions = 0;
  async function render(pending: boolean) {
    await act(async () => {
      root.render(createElement(MarketplaceOpening, {
        pending,
        children: createElement('button', { type: 'button', onClick: () => { actions++; } }, '查看工具目录'),
      }));
    });
  }
  return { target, render, actions: () => actions };
}

test('市场首屏加载有状态，资源就绪立即可用，遮幕结束后刷新不重播', async (unit) => {
  const state = await fixture(unit);
  await state.render(true);
  assert.ok(state.target.querySelector('[role="status"][aria-label="正在加载市场资源"]'));
  assert.equal(state.target.querySelector('button'), null);
  await state.render(false);
  assert.equal(state.target.querySelector('[role="status"][aria-label="正在加载市场资源"]'), null);
  const content = state.target.querySelector('button');
  assert.ok(content);
  assert.equal(content.textContent, '查看工具目录');
  assert.ok(state.target.querySelector('[data-marketplace-reveal]'));
  await act(async () => { content.click(); });
  assert.equal(state.actions(), 1);
  await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 550)); });
  assert.equal(state.target.querySelector('[data-marketplace-reveal]'), null);
  assert.equal(state.target.querySelector('button'), content);
  await state.render(true);
  assert.ok(state.target.querySelector('[role="status"][aria-label="正在加载市场资源"]'));
  await state.render(false);
  assert.equal(state.target.querySelector('[data-marketplace-reveal]'), null);
  assert.equal(state.target.querySelector('button')?.textContent, '查看工具目录');
});

test('减少动态时保留加载状态，资源就绪直接展示内容并跳过遮幕', async (unit) => {
  const state = await fixture(unit, true);
  await state.render(true);
  assert.ok(state.target.querySelector('[role="status"][aria-label="正在加载市场资源"]'));
  await state.render(false);
  assert.equal(state.target.querySelector('[role="status"][aria-label="正在加载市场资源"]'), null);
  assert.equal(state.target.querySelector('[data-marketplace-reveal]'), null);
  const content = state.target.querySelector('button');
  assert.ok(content);
  assert.equal(content.textContent, '查看工具目录');
  await act(async () => { content.click(); });
  assert.equal(state.actions(), 1);
});
