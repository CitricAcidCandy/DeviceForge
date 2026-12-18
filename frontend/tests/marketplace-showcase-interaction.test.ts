import test from 'node:test';
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import type { MarketplaceEntry } from '../plugins/marketplace/src/model/types/index.ts';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

const entries: readonly MarketplaceEntry[] = ['设备投屏', '日志采集', '自动化助手'].map((name, index) => ({
  metadata_version: 1, id: `showcase-${index}`, kind: 'plugin', name, version: '1.0.0',
  summary: `${name}的用途说明`, description: `${name}的详细说明`,
  keywords: [], categories: ['function'], applies_to: ['deviceforge'],
  supports_mcp: 'none', supports_agent: false, restart_policy: 'none',
  platforms: [], architectures: [], details: {}, source: 'https://market.example.test', sourceName: '测试市场',
}));

async function fixture(unit: TestContext) {
  const parser = registerCompositionStartupImports();
  assert.deepEqual(parser.diagnostics, []);
  const browser = new JSDOM('<!doctype html><html><body><div id="market-viewport" data-product-page="marketplace"><div id="hero"></div></div></body></html>',
    { url: 'http://127.0.0.1:7031', pretendToBeVisual: true });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: browser.window, document: browser.window.document, navigator: browser.window.navigator,
    HTMLElement: browser.window.HTMLElement, Element: browser.window.Element, Node: browser.window.Node,
    HTMLButtonElement: browser.window.HTMLButtonElement, MutationObserver: browser.window.MutationObserver,
    getComputedStyle: browser.window.getComputedStyle.bind(browser.window),
    requestAnimationFrame: browser.window.requestAnimationFrame.bind(browser.window),
    cancelAnimationFrame: browser.window.cancelAnimationFrame.bind(browser.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  let actualNetwork = 0;
  unit.mock.method(globalThis, 'fetch', async () => {
    actualNetwork++;
    throw new Error('资源展示交互单元不允许真实联网');
  });
  const { createRoot } = await import('react-dom/client');
  const { MarketplaceHero } = await import('../plugins/marketplace/src/workbench/showcase/hero.tsx');
  const target = browser.window.document.getElementById('hero');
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
  const detailCalls: { entry: MarketplaceEntry; button: HTMLButtonElement }[] = [];
  await act(async () => {
    root.render(createElement(MarketplaceHero, {
      entries, onDetail: (entry: MarketplaceEntry, button: HTMLButtonElement) => { detailCalls.push({ entry, button }); },
    }));
  });
  const section = target.querySelector<HTMLElement>('section[aria-label="资源展示"]');
  assert.ok(section);
  const viewport = browser.window.document.getElementById('market-viewport');
  assert.ok(viewport);
  const label = () => section.querySelector('h2')?.textContent?.trim();
  async function event(node: Element, input: Event) {
    await act(async () => { node.dispatchEvent(input); });
    return input;
  }
  function key(keyValue: string) {
    return new browser.window.KeyboardEvent('keydown', { key: keyValue, bubbles: true, cancelable: true });
  }
  function wheel(deltaX: number, deltaY: number) {
    return new browser.window.WheelEvent('wheel', { deltaX, deltaY, bubbles: true, cancelable: true });
  }
  function pointer(type: string, clientX: number, clientY: number) {
    const input = new browser.window.MouseEvent(type, { clientX, clientY, button: 0, bubbles: true, cancelable: true });
    Object.defineProperties(input, {
      pointerId: { value: 1 }, pointerType: { value: 'mouse' }, isPrimary: { value: true },
    });
    return input;
  }
  return {
    browser, target, section, viewport, detailCalls, label, event, key, wheel, pointer,
    network: () => actualNetwork,
  };
}

function button(root: ParentNode, label: string) {
  const selected = root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  assert.ok(selected, `未找到资源展示操作：${label}`);
  return selected;
}

test('资源展示按钮支持首尾往返和快速反向，详情始终对应当前条目', async (unit) => {
  const state = await fixture(unit);
  assert.equal(state.label(), '设备投屏');
  await act(async () => { button(state.section, '上一项资源').click(); });
  assert.equal(state.label(), '自动化助手');
  await act(async () => {
    button(state.section, '下一项资源').click();
    button(state.section, '下一项资源').click();
    button(state.section, '上一项资源').click();
  });
  assert.equal(state.label(), '设备投屏');
  const currentDetail = button(state.section, '查看展示资源 设备投屏 详情');
  await act(async () => { currentDetail.click(); });
  assert.equal(state.detailCalls.length, 1);
  assert.equal(state.detailCalls[0]?.entry, entries[0]);
  assert.equal(state.detailCalls[0]?.button, currentDetail);
  assert.equal(state.network(), 0);
});

test('资源展示获得焦点后左右键切换，输入框和子按钮按键继续原有行为', async (unit) => {
  const state = await fixture(unit);
  assert.equal(state.section.tabIndex, 0);
  state.section.focus();
  assert.equal(state.browser.window.document.activeElement, state.section);
  const forward = await state.event(state.section, state.key('ArrowRight'));
  assert.equal(state.label(), '日志采集');
  assert.equal(forward.defaultPrevented, true);
  const child = button(state.section, '下一项资源');
  child.focus();
  const childKey = await state.event(child, state.key('ArrowRight'));
  assert.equal(state.label(), '日志采集');
  assert.equal(childKey.defaultPrevented, false);
  const input = state.browser.window.document.createElement('input');
  state.section.append(input);
  input.focus();
  const inputKey = await state.event(input, state.key('ArrowLeft'));
  assert.equal(state.label(), '日志采集');
  assert.equal(inputKey.defaultPrevented, false);
  input.remove();
  state.section.focus();
  await state.event(state.section, state.key('ArrowLeft'));
  assert.equal(state.label(), '设备投屏');
});

test('横向滚轮在同一输入簇只换一项，纵向滚动保持页面浏览', async (unit) => {
  const state = await fixture(unit);
  const vertical = await state.event(state.section, state.wheel(4, 120));
  assert.equal(vertical.defaultPrevented, false);
  assert.equal(state.label(), '设备投屏');
  await state.event(state.section, state.wheel(120, 4));
  assert.equal(state.label(), '日志采集');
  await state.event(state.section, state.wheel(120, 4));
  await state.event(state.section, state.wheel(120, 4));
  assert.equal(state.label(), '日志采集');
  const laterVertical = await state.event(state.section, state.wheel(0, 120));
  assert.equal(laterVertical.defaultPrevented, false);
  assert.equal(state.label(), '日志采集');
});

test('资源展示横拖越过阈值才切换，短拖和竖拖不误选', async (unit) => {
  const state = await fixture(unit);
  await state.event(state.section, state.pointer('pointerdown', 300, 150));
  await state.event(state.section, state.pointer('pointermove', 280, 151));
  await state.event(state.section, state.pointer('pointerup', 280, 151));
  assert.equal(state.label(), '设备投屏');
  await state.event(state.section, state.pointer('pointerdown', 300, 150));
  await state.event(state.section, state.pointer('pointermove', 290, 270));
  await state.event(state.section, state.pointer('pointerup', 290, 270));
  assert.equal(state.label(), '设备投屏');
  await state.event(state.section, state.pointer('pointerdown', 300, 150));
  await state.event(state.section, state.pointer('pointermove', 210, 154));
  await state.event(state.section, state.pointer('pointerup', 210, 154));
  assert.equal(state.label(), '日志采集');
  await state.event(state.section, state.pointer('pointerdown', 210, 154));
  await state.event(state.section, state.pointer('pointermove', 300, 150));
  await state.event(state.section, state.pointer('pointerup', 300, 150));
  assert.equal(state.label(), '设备投屏');
});

test('操作按钮上的指针手势不被作为场景拖动，单击只产生一次选择', async (unit) => {
  const state = await fixture(unit);
  const next = button(state.section, '下一项资源');
  await state.event(next, state.pointer('pointerdown', 300, 150));
  await state.event(next, state.pointer('pointermove', 210, 150));
  await state.event(next, state.pointer('pointerup', 210, 150));
  assert.equal(state.label(), '设备投屏');
  await act(async () => { next.click(); });
  assert.equal(state.label(), '日志采集');
  assert.equal(state.detailCalls.length, 0);
});

test('功能示意一次点击立即回应且可继续，演示不联网或执行安装', async (unit) => {
  const state = await fixture(unit);
  const demo = button(state.section, '试用功能示意');
  const result = () => state.section.querySelector('[role="status"][aria-label="功能示意结果"]')?.textContent?.trim();
  const before = result();
  await act(async () => { demo.click(); });
  const first = result();
  assert.ok(first);
  assert.notEqual(first, before);
  await act(async () => { demo.click(); });
  const second = result();
  assert.ok(second);
  assert.notEqual(second, first);
  assert.match(state.section.textContent ?? '', /功能示意/u);
  assert.equal(state.label(), '设备投屏');
  assert.equal(state.detailCalls.length, 0);
  assert.equal(state.network(), 0);
});

test('纵向滚动不切换资源，不重建当前演示按钮和状态', async (unit) => {
  const state = await fixture(unit);
  await act(async () => { button(state.section, '下一项资源').click(); });
  const selectedName = state.label();
  const subject = button(state.section, '试用功能示意');
  await act(async () => { subject.click(); });
  const scrollFrame = async () => {
    await act(async () => {
      state.viewport.dispatchEvent(new state.browser.window.Event('scroll'));
      await new Promise<void>((resolve) => { state.browser.window.requestAnimationFrame(() => resolve()); });
    });
  };
  state.viewport.scrollTop = 140;
  await scrollFrame();
  assert.equal(state.label(), selectedName);
  assert.equal(button(state.section, '试用功能示意'), subject);
  assert.equal(state.section.querySelector('[aria-label="功能示意结果"]')?.textContent, '已响应 1 次演示操作。');
  state.viewport.scrollTop = 0;
  await scrollFrame();
  assert.equal(state.label(), selectedName);
  assert.equal(button(state.section, '试用功能示意'), subject);
  assert.equal(state.section.querySelector('[aria-label="功能示意结果"]')?.textContent, '已响应 1 次演示操作。');
  assert.equal(state.network(), 0);
});

test('快速切换并反向后延迟主体归到同一资源，旧场景不会覆盖新选择', async (unit) => {
  const state = await fixture(unit);
  const pause = async (milliseconds: number) => {
    await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, milliseconds)); });
  };
  const subjectImage = () => button(state.section, '试用功能示意').querySelector('svg[role="img"]');
  await act(async () => { button(state.section, '下一项资源').click(); });
  await pause(150);
  const analysisGraphic = subjectImage()?.innerHTML;
  assert.ok(analysisGraphic);
  await act(async () => { button(state.section, '下一项资源').click(); });
  await pause(35);
  await act(async () => { button(state.section, '下一项资源').click(); });
  await pause(35);
  await act(async () => { button(state.section, '上一项资源').click(); });
  await act(async () => { button(state.section, '上一项资源').click(); });
  assert.equal(state.label(), '日志采集');
  await pause(150);
  assert.equal(state.label(), '日志采集');
  assert.ok(button(state.section, '查看展示资源 日志采集 详情'));
  assert.equal(subjectImage()?.getAttribute('aria-label'), '日志采集的功能示意图');
  assert.equal(subjectImage()?.querySelector('title')?.textContent, '日志采集 · 功能示意');
  assert.equal(subjectImage()?.innerHTML, analysisGraphic);
  assert.equal(state.network(), 0);
});
