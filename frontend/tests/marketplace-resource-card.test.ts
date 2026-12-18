import test from 'node:test';
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import type { Dispose } from '../src/plugin-sdk/index.ts';
import type { MarketplaceEntry } from '../plugins/marketplace/src/model/types/index.ts';
import type { MarketplaceCardProps } from '../plugins/marketplace/src/workbench/components/MarketplaceCard/index.tsx';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

const pluginEntry: MarketplaceEntry = {
  metadata_version: 1, id: 'compact-resource', kind: 'plugin', name: '轻巧设备工具', version: '1.0.0',
  summary: '轻巧设备工具', description: '在电脑上管理设备。', keywords: [], categories: ['device'],
  applies_to: ['internal-project-marker'], supports_mcp: 'none', supports_agent: false,
  restart_policy: 'none', platforms: ['Windows'], architectures: ['x64'],
  details: { plugin_kind: 'browser' }, resource_id: 'a'.repeat(64),
  source: 'https://long-market-source.example.test/unique-origin-marker',
  sourceName: 'https://long-market-source.example.test/unique-market-name-marker',
};

async function fixture(unit: TestContext) {
  const parser = registerCompositionStartupImports();
  assert.deepEqual(parser.diagnostics, []);
  const browser = new JSDOM('<!doctype html><html><body><div id="resource-card"></div></body></html>',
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
  const { createRoot } = await import('react-dom/client');
  const { installPublicUi } = await import('../src/app/public-ui.ts');
  const removeUi: Dispose = installPublicUi();
  const { MarketplaceCard } = await import('../plugins/marketplace/src/workbench/components/MarketplaceCard/index.tsx');
  const target = browser.window.document.getElementById('resource-card');
  assert.ok(target);
  const root = createRoot(target);
  unit.after(async () => {
    try { await act(async () => { root.unmount(); }); }
    finally {
      await removeUi(); parser.dispose(); browser.window.close();
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });
  const details: HTMLButtonElement[] = [], previews: HTMLButtonElement[] = [], installs: HTMLButtonElement[] = [];
  let downloads = 0, removals = 0, configurations = 0;
  async function render(entry: MarketplaceEntry, overrides: Partial<MarketplaceCardProps> = {}) {
    await act(async () => {
      root.render(createElement(MarketplaceCard, {
        entry, appearance: 'showcase', busy: false,
        onDetail: (button: HTMLButtonElement) => { details.push(button); },
        onPreviewDetail: (button: HTMLButtonElement) => { previews.push(button); },
        onInstall: (button: HTMLButtonElement) => { installs.push(button); },
        onDownload: () => { downloads++; },
        onRemove: () => { removals++; }, onConfigure: () => { configurations++; },
        ...overrides,
      }));
    });
  }
  return {
    browser, target, render, details, previews, installs,
    downloads: () => downloads, removals: () => removals, configurations: () => configurations,
  };
}

function button(root: ParentNode, label: string) {
  const selected = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find((item) => item.textContent?.trim() === label);
  assert.ok(selected, `未找到资源卡片操作：${label}`);
  return selected;
}

function detailButton(root: ParentNode, label: string) {
  const selected = root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  assert.ok(selected, `未找到资源卡片详情入口：${label}`);
  return selected;
}

function assertNoSourceTail(root: ParentNode, entry: MarketplaceEntry) {
  const text = root.textContent ?? '';
  assert.equal(text.includes(entry.sourceName), false);
  assert.equal(text.includes(entry.source), false);
  for (const marker of entry.applies_to) assert.equal(text.includes(marker), false);
}

test('新版插件卡保留两处详情与安装入口，去掉来源尾部并保留阻断和清理告警', async (unit) => {
  const state = await fixture(unit);
  await state.render(pluginEntry);
  assertNoSourceTail(state.target, pluginEntry);
  const title = detailButton(state.target, `查看 ${pluginEntry.name} 详情`);
  const preview = detailButton(state.target, `查看预览中的 ${pluginEntry.name} 详情`);
  const card = state.target.querySelector('article[data-marketplace-resource]');
  assert.ok(card);
  assert.equal([...card.querySelectorAll('p')].some((paragraph) =>
    !preview.contains(paragraph) && paragraph.textContent?.trim() === pluginEntry.name), false);
  const install = button(state.target, '安装');
  assert.equal(install.disabled, false);
  assert.equal([...state.target.querySelectorAll('button')].some((item) => /^下载/u.test(item.textContent?.trim() ?? '')), false);
  await act(async () => { title.click(); preview.click(); install.click(); });
  assert.deepEqual(state.details, [title]);
  assert.deepEqual(state.previews, [preview]);
  assert.deepEqual(state.installs, [install]);
  assert.equal(install instanceof state.browser.window.HTMLButtonElement, true);
  assert.equal(state.downloads(), 0);
  assert.equal(state.removals(), 0);
  assert.equal(state.configurations(), 0);
  await state.render({ ...pluginEntry, metadataIssues: ['插件元数据缺少必要字段'] }, { cleanupWarning: true });
  const blocked = button(state.target, '安装');
  assert.equal(blocked.disabled, true);
  assert.match(state.target.textContent ?? '', /元数据不完整|插件元数据缺少必要字段/u);
  const statuses = [...state.target.querySelectorAll('[role="status"]')].map((status) => status.textContent ?? '').join(' ');
  assert.match(statuses, /上次组件操作告警|资源回收未确认/u);
  await act(async () => { blocked.click(); });
  assert.equal(state.installs.length, 1);
  assertNoSourceTail(state.target, pluginEntry);
});

test('新版工具卡主下载只调用下载回调，标题和预览仍可进入详情', async (unit) => {
  const state = await fixture(unit);
  const tool: MarketplaceEntry = { ...pluginEntry, kind: 'tool', name: '日志导出工具', summary: '导出选中的日志文件。', details: {} };
  await state.render(tool);
  assertNoSourceTail(state.target, tool);
  const download = button(state.target, '下载');
  assert.equal(download.disabled, false);
  assert.equal([...state.target.querySelectorAll('button')].some((item) => item.textContent?.trim() === '安装'), false);
  await act(async () => { download.click(); });
  assert.equal(state.downloads(), 1);
  assert.equal(state.installs.length, 0);
  assert.equal(state.details.length, 0);
  assert.equal(state.previews.length, 0);
  const title = detailButton(state.target, `查看 ${tool.name} 详情`);
  const preview = detailButton(state.target, `查看预览中的 ${tool.name} 详情`);
  await act(async () => { title.click(); preview.click(); });
  assert.deepEqual(state.details, [title]);
  assert.deepEqual(state.previews, [preview]);
  assert.equal(state.downloads(), 1);
  assert.equal(state.removals(), 0);
  assert.equal(state.configurations(), 0);
});

test('同时提及移动平台与性能的工具预览展示性能读数，不误分为投屏', async (unit) => {
  const state = await fixture(unit);
  const performanceTool: MarketplaceEntry = {
    ...pluginEntry, name: 'iOS和安卓性能调试工具', summary: '查看运行时性能。',
  };
  await state.render(performanceTool);
  const preview = detailButton(state.target, `查看预览中的 ${performanceTool.name} 详情`);
  const graphic = preview.querySelector('svg[role="img"]');
  assert.ok(graphic);
  const content = graphic.textContent ?? '';
  for (const label of ['性能概览', '帧耗时', 'CPU', '内存']) {
    assert.ok(content.includes(label), `性能预览缺少语义读数：${label}`);
  }
  assert.equal(state.downloads(), 0);
  assert.equal(state.installs.length, 0);
});
