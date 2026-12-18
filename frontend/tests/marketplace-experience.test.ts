import test from 'node:test';
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import { act } from 'react';
import type {
  Dispose, HostResult, JsonValue, WorkspaceInstance, WorkspaceViewContext,
} from '../src/plugin-sdk/index.ts';
import { marketContext } from '../plugins/marketplace/tests/context.ts';
import {
  MARKETPLACE_EXPERIENCE_KEY,
  readMarketplaceExperience,
  writeMarketplaceExperience,
} from '../plugins/marketplace/src/workbench/experience-preference.ts';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

test('市场界面偏好缺失、未知或读取失败时默认新版', () => {
  assert.equal(MARKETPLACE_EXPERIENCE_KEY, 'deviceforge.marketplace.experience');
  assert.equal(readMarketplaceExperience(null), 'showcase');
  for (const value of [null, '', 'unknown', 'showcase']) {
    assert.equal(readMarketplaceExperience({ getItem: () => value }), 'showcase');
  }
  assert.equal(readMarketplaceExperience({ getItem: () => 'classic' }), 'classic');
  assert.equal(readMarketplaceExperience({ getItem: () => { throw new Error('存储不可读'); } }), 'showcase');
});

test('市场界面偏好使用独立键，保存失败不阻止切换', () => {
  const changes: [string, string][] = [];
  const storage = { setItem: (key: string, value: string) => { changes.push([key, value]); } };
  writeMarketplaceExperience('classic', storage);
  writeMarketplaceExperience('showcase', storage);
  assert.deepEqual(changes, [
    [MARKETPLACE_EXPERIENCE_KEY, 'classic'],
    [MARKETPLACE_EXPERIENCE_KEY, 'showcase'],
  ]);
  assert.doesNotThrow(() => writeMarketplaceExperience('classic', null));
  assert.doesNotThrow(() => writeMarketplaceExperience('classic', {
    setItem: () => { throw new Error('存储不可写'); },
  }));
});

function directory(): HostResult<JsonValue> {
  const empty = { known: true, pending: false, entries: [], error: null, logId: null };
  return { logId: 'memory-browser-directory', data: {
    snapshotVersion: 1, packages: empty, installations: empty,
    runtime: [], bundled: [], clients: [], progress: null, cleanup: [], workspaceCleanup: [],
  } };
}

async function fixture(unit: TestContext, initialPreference?: string) {
  const parser = registerCompositionStartupImports();
  assert.deepEqual(parser.diagnostics, []);
  const browser = new JSDOM('<!doctype html><html><body><div id="market"></div></body></html>',
    { url: 'http://127.0.0.1:7031', pretendToBeVisual: true });
  browser.window.HTMLElement.prototype.scrollIntoView = () => {};
  if (initialPreference !== undefined) browser.window.localStorage.setItem(MARKETPLACE_EXPERIENCE_KEY, initialPreference);
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: browser.window, document: browser.window.document, navigator: browser.window.navigator,
    HTMLElement: browser.window.HTMLElement, Element: browser.window.Element, Node: browser.window.Node,
    NodeFilter: browser.window.NodeFilter, HTMLSelectElement: browser.window.HTMLSelectElement,
    DocumentFragment: browser.window.DocumentFragment, HTMLInputElement: browser.window.HTMLInputElement,
    HTMLFormElement: browser.window.HTMLFormElement, HTMLButtonElement: browser.window.HTMLButtonElement,
    CustomEvent: browser.window.CustomEvent, MutationObserver: browser.window.MutationObserver,
    getComputedStyle: browser.window.getComputedStyle.bind(browser.window),
    requestAnimationFrame: browser.window.requestAnimationFrame.bind(browser.window),
    cancelAnimationFrame: browser.window.cancelAnimationFrame.bind(browser.window),
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  let actualNetwork = 0;
  unit.mock.method(globalThis, 'fetch', async () => {
    actualNetwork++;
    throw new Error('市场切换单元不允许真实联网');
  });
  const managementCalls: JsonValue[] = [], transportPaths: string[] = [];
  const context = marketContext({
    request: async (input) => {
      transportPaths.push(input.path);
      return { data: [], logId: 'memory-server-directory' };
    },
    call: async (input) => {
      managementCalls.push(input);
      return directory();
    },
  });
  const lifetime = new AbortController();
  const snapshot: WorkspaceInstance = {
    instanceId: 'market_experience.main', workspaceId: 'market_experience.workspace', pluginId: 'market_experience',
    provider: { pluginId: 'deviceforge_marketplace', viewId: 'deviceforge_marketplace.main' },
    visible: true, target: null, generation: 1, providerGeneration: 1, state: 'ready', reason: null,
  };
  const instance: WorkspaceViewContext = {
    signal: lifetime.signal, snapshot: () => snapshot,
    subscribeVisibility: () => () => undefined,
  };
  let release: Dispose | null = null, removeUi: Dispose | null = null, removeMarket: Dispose | null = null;
  async function unmount() {
    const dispose = release;
    release = null;
    if (dispose) await act(async () => { await dispose(); });
  }
  unit.after(async () => {
    try { await unmount(); await removeMarket?.(); lifetime.abort(); }
    finally {
      await removeUi?.(); parser.dispose(); browser.window.close();
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });
  const { installPublicUi } = await import('../src/app/public-ui.ts');
  removeUi = installPublicUi();
  const { createMarketplace } = await import('../plugins/marketplace/src/model/index.ts');
  const marketplace = createMarketplace(async () => Response.json({ entries: [], total: 0, offset: 0, limit: 24 }), { storage: null });
  removeMarket = marketplace.dispose;
  const { mountMarketplace } = await import('../plugins/marketplace/src/view.tsx');
  const root = browser.window.document.getElementById('market');
  assert.ok(root);
  async function mount() {
    await act(async () => { release = await mountMarketplace(root!, context, instance, marketplace); });
  }
  await mount();
  return { browser, root, managementCalls, transportPaths, mount, unmount, network: () => actualNetwork };
}

function button(root: ParentNode, label: string) {
  const found = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find((entry) => (entry.getAttribute('aria-label') ?? entry.textContent?.trim()) === label);
  assert.ok(found, `未找到市场入口：${label}`);
  return found;
}

function search(root: ParentNode) {
  const input = root.querySelector<HTMLInputElement>('input[aria-label="搜索市场"]');
  assert.ok(input);
  return input;
}

async function typeSearch(input: HTMLInputElement, content: string) {
  const owner = input.ownerDocument.defaultView;
  assert.ok(owner);
  const setter = Object.getOwnPropertyDescriptor(owner.HTMLInputElement.prototype, 'value')?.set;
  assert.ok(setter);
  await act(async () => {
    setter.call(input, content);
    input.dispatchEvent(new owner.Event('input', { bubbles: true }));
  });
}

test('仅显示市场列表，忽略旧版偏好，搜索及目录管理仍可用', async (unit) => {
  const state = await fixture(unit, 'classic');
  for (const label of ['本地导入', '上传发布', '发现资源']) assert.ok(button(state.root, label));
  assert.doesNotMatch(state.root.textContent ?? '', /切回旧版|体验新版|卡片/);
  await typeSearch(search(state.root), '设备');
  assert.equal(search(state.root).value, '设备');
  const nav = state.root.querySelector('[aria-label="市场导航"]');
  assert.ok(nav);
  await act(async () => { button(nav, '工具').click(); });
  assert.equal(search(state.root).value, '设备');
  await state.unmount();
  await state.mount();
  assert.doesNotMatch(state.root.textContent ?? '', /切回旧版|体验新版|卡片/);
  assert.equal(state.network(), 0);
});
