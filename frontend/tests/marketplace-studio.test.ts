import test from 'node:test';
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { act, createElement, type ReactNode } from 'react';
import { JSDOM } from 'jsdom';
import type { Dispose, HostResult, JsonValue, WorkspaceInstance, WorkspaceViewContext } from '../src/plugin-sdk/index.ts';
import type { MarketplaceEntry } from '../plugins/marketplace/src/model/types/index.ts';
import type { PackageInfo } from '../plugins/marketplace/src/workbench/api/index.ts';
import type { PluginInstallation } from '../plugins/marketplace/src/workbench/installations.ts';
import { metadataIssues } from '../plugins/marketplace/src/model/utils/metadata.ts';
import { marketContext } from '../plugins/marketplace/tests/context.ts';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

const entries: readonly MarketplaceEntry[] = [
  {
    metadata_version: 1, id: 'studio_device', name: '设备管理插件', kind: 'plugin', version: '1.0.0',
    summary: '查看设备状态并管理设备应用。', description: '提供设备目录和应用管理入口。',
    keywords: [], categories: ['function'], applies_to: ['deviceforge'], supports_mcp: 'none',
    supports_agent: false, restart_policy: 'none', platforms: ['Windows'], architectures: ['x64'],
    details: { plugin_kind: 'browser' }, resource_id: 'a'.repeat(64),
    source: 'https://studio-market.example.test', sourceName: '测试资源来源',
  },
  {
    metadata_version: 1, id: 'studio_logs', name: '日志导出工具', kind: 'tool', version: '1.0.0',
    summary: '筛选日志并导出记录。', description: '根据选择的日志范围导出文件。',
    keywords: [], categories: ['utility'], applies_to: ['deviceforge'], supports_mcp: 'none',
    supports_agent: false, restart_policy: 'none', platforms: [], architectures: [],
    details: { tool_type: 'log_export' }, resource_id: 'b'.repeat(64),
    source: 'https://studio-market.example.test', sourceName: '测试资源来源',
  },
];

function directory(installations: readonly PluginInstallation[] = [], packages: readonly PackageInfo[] = [], bundled: readonly JsonValue[] = []): HostResult<JsonValue> {
  const empty = { known: true, pending: false, entries: [], error: null, logId: null };
  return { data: { snapshotVersion: 1, packages: { ...empty, entries: packages.map((value) => ({
    id: value.id, kind: value.kind, version: value.version, entry_path: value.entry_path,
    runtime: value.runtime, installed_at: value.installed_at,
    api_version: value.api_version ?? null, entry_url: value.entry_url ?? null,
  })) },
    installations: { ...empty, entries: installations.map((value) => ({
      id: value.id, name: value.name, version: value.version, revision: value.revision,
      enabled: value.enabled, status: value.status, summary: value.summary, description: value.description,
      failure: value.failure ? { phase: value.failure.phase, reason: value.failure.reason } : null,
      components: value.components.map((component) => ({ ...component })),
    })) },
    runtime: [], bundled: [...bundled], clients: [], progress: null, cleanup: [], workspaceCleanup: [] }, logId: 'memory-studio-directory' };
}

async function fixture(unit: TestContext, direct = false, installations: readonly PluginInstallation[] = [], packages: readonly PackageInfo[] = [], bundled: readonly JsonValue[] = []) {
  for (const entry of entries) assert.deepEqual(metadataIssues(entry), [], `市场基线夹具元数据必须完整：${entry.name}`);
  const parser = registerCompositionStartupImports();
  assert.deepEqual(parser.diagnostics, []);
  const browser = new JSDOM('<!doctype html><html><body><main></main></body></html>', {
    url: 'http://127.0.0.1:7031/#/marketplace', pretendToBeVisual: true,
  });
  const w = browser.window;
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.matchMedia = (media) => ({
    media, matches: false, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => true,
  });
  class FixtureIntersectionObserver implements IntersectionObserver {
    readonly root = null;
    readonly rootMargin = '0px';
    readonly thresholds = [0];
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords(): IntersectionObserverEntry[] { return []; }
  }
  class FixtureResizeObserver implements ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: w, document: w.document, navigator: w.navigator,
    HTMLElement: w.HTMLElement, Element: w.Element, Node: w.Node, NodeFilter: w.NodeFilter,
    HTMLInputElement: w.HTMLInputElement, HTMLButtonElement: w.HTMLButtonElement,
    HTMLFormElement: w.HTMLFormElement, HTMLSelectElement: w.HTMLSelectElement,
    DocumentFragment: w.DocumentFragment, MutationObserver: w.MutationObserver, CustomEvent: w.CustomEvent,
    IntersectionObserver: FixtureIntersectionObserver, ResizeObserver: FixtureResizeObserver,
    Event: w.Event, KeyboardEvent: w.KeyboardEvent, FocusEvent: w.FocusEvent,
    getComputedStyle: w.getComputedStyle.bind(w), requestAnimationFrame: w.requestAnimationFrame.bind(w),
    cancelAnimationFrame: w.cancelAnimationFrame.bind(w), IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  let network = 0, writes = 0;
  unit.mock.method(globalThis, 'fetch', async () => {
    network++;
    throw new Error('市场工作台单元禁止真实网络');
  });
  const { installPublicUi } = await import('../src/app/public-ui.ts');
  const removeUi = installPublicUi();
  const target = w.document.querySelector('main');
  assert.ok(target);
  const queries: URLSearchParams[] = [];
  const context = marketContext({
    request: async (input) => {
      if (input.method && input.method !== 'GET') { writes++; throw new Error('禁止管理写入'); }
      return { data: [], logId: 'memory-studio-server-directory' };
    },
    call: async (input) => {
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
        (input.action !== 'snapshot' && input.action !== 'refresh')) {
        writes++; throw new Error('禁止插件管理操作');
      }
      return directory(installations, packages, bundled);
    },
  });
  const { createMarketplace } = await import('../plugins/marketplace/src/model/index.ts');
  const marketplace = createMarketplace(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (init?.method && init.method !== 'GET' || !url.pathname.endsWith('/catalog')) {
      writes++; throw new Error('禁止真实下载、安装或发布');
    }
    queries.push(new URLSearchParams(url.searchParams));
    return Response.json({ entries, total: entries.length, offset: 0, limit: 24 });
  }, { storage: null });
  const lifetime = new AbortController();
  const snapshot: WorkspaceInstance = {
    instanceId: 'market-studio.main', workspaceId: 'market-studio.workspace', pluginId: 'market-studio',
    provider: { pluginId: 'deviceforge_marketplace', viewId: 'deviceforge_marketplace.main' },
    target: null, visible: true, generation: 1, providerGeneration: 1, state: 'ready', reason: null,
  };
  const instance: WorkspaceViewContext = {
    signal: lifetime.signal, snapshot: () => snapshot, subscribeVisibility: () => () => undefined,
  };
  const { mountMarketplace } = await import('../plugins/marketplace/src/view.tsx');
  let release: Dispose | null = null;
  unit.after(async () => {
    try {
      await act(async () => { await release?.(); });
      await marketplace.dispose(); lifetime.abort();
    }
    finally {
      await removeUi(); parser.dispose(); browser.window.close();
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });
  let renderComponent: ((element: ReactNode) => Promise<void>) | null = null;
  if (direct) {
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(target);
    release = () => { root.unmount(); };
    renderComponent = async (element) => { await act(async () => { root.render(element); }); };
  } else await act(async () => { release = await mountMarketplace(target, context, instance, marketplace); });
  async function settleCatalog() { await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 230)); }); }
  if (!direct) await settleCatalog();
  return { browser, target, document: w.document, queries, settleCatalog, renderComponent, writes: () => writes, network: () => network };
}

function named(root: ParentNode, label: string) {
  const button = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find((item) => (item.getAttribute('aria-label') ?? item.textContent?.trim()) === label);
  assert.ok(button, `缺少市场工作台操作：${label}`);
  return button;
}

async function click(button: HTMLButtonElement) { await act(async () => { button.focus(); button.click(); }); }

async function select(root: ParentNode, label: string, optionLabel: string) {
  const control = root.querySelector<HTMLButtonElement>(`[role="combobox"][aria-label="${label}"]`);
  assert.ok(control, `缺少市场筛选：${label}`);
  await click(control);
  const option = [...control.ownerDocument.querySelectorAll<HTMLElement>('[role="option"]')]
    .find((item) => item.textContent?.trim() === optionLabel);
  assert.ok(option, `缺少市场筛选选项：${optionLabel}`);
  await act(async () => { option.click(); });
  assert.equal(control.textContent?.trim(), optionLabel);
}

async function type(input: HTMLInputElement, value: string) {
  const w = input.ownerDocument.defaultView;
  assert.ok(w);
  const setter = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value')?.set;
  assert.ok(setter);
  await act(async () => { setter.call(input, value); input.dispatchEvent(new w.Event('input', { bubbles: true })); });
}

function inspection(root: ParentNode, name: string) {
  const result = root.querySelector<HTMLElement>(`section[role="region"][aria-label="${name} 详情"]`);
  assert.ok(result);
  return result;
}

function card(root: ParentNode, name: string) {
  const result = named(root, `查看 ${name} 详情`).closest<HTMLElement>('article[data-studio-card]');
  assert.ok(result);
  return result;
}

test('新版市场搜索、类型与分类只更新当前查询，保留真实资源入口', async (unit) => {
  const state = await fixture(unit);
  const search = state.target.querySelector<HTMLInputElement>('[aria-label="搜索市场"]');
  assert.ok(search);
  assert.ok(named(state.target, '切回旧版'));
  assert.ok(named(state.target, '查看 设备管理插件 详情'));
  assert.equal(state.target.querySelectorAll('button[aria-label="查看 设备管理插件 详情"]').length, 1);
  await type(search, '设备');
  await state.settleCatalog();
  assert.equal(state.queries.at(-1)?.get('q'), '设备');
  const navigation = state.target.querySelector('[aria-label="市场导航"]');
  assert.ok(navigation);
  await click(named(navigation, '插件'));
  await state.settleCatalog();
  assert.equal(state.queries.at(-1)?.get('kind'), 'plugin');
  assert.equal(state.queries.at(-1)?.get('q'), '设备');
  await click(named(navigation, '全部条目'));
  await state.settleCatalog();
  assert.equal(state.queries.at(-1)?.has('kind'), false);
  assert.equal(state.queries.at(-1)?.get('q'), '设备');
  await select(state.target, '用途分类', '设备');
  await state.settleCatalog();
  assert.equal(state.queries.at(-1)?.get('category'), 'device');
  assert.equal(search.value, '设备');
  assert.equal(state.document.querySelector('[role="dialog"]'), null);
  assert.equal(state.writes(), 0);
  assert.equal(state.network(), 0);
});

test('名称与默认图标分别往返同一资源，同屏技术资料保持身份且不伪造功能演示', async (unit) => {
  const state = await fixture(unit);
  await click(named(state.target, '卡片'));
  const selectedCard = card(state.target, '设备管理插件');
  const trigger = named(selectedCard, '查看 设备管理插件 详情');
  assert.equal(selectedCard.querySelectorAll('button[aria-label="查看 设备管理插件 详情"]').length, 1);
  const previewTrigger = named(selectedCard, '打开 设备管理插件 详情');
  const catalogueCover = previewTrigger.closest('[data-studio-cover]'); assert.ok(catalogueCover);
  assert.equal(previewTrigger === trigger, false, '名称和媒体预览各自提供真实详情入口');
  assert.equal(trigger.querySelector('[data-resource-title]')?.textContent, '设备管理插件');
  const originalQueries = state.queries.map((query) => query.toString());
  await click(trigger);
  const detail = inspection(state.target, '设备管理插件');
  const detailCover = detail.querySelector('[data-studio-cover]'); assert.ok(detailCover);
  assert.equal(detailCover.getAttribute('data-studio-cover-key'), catalogueCover.getAttribute('data-studio-cover-key'));
  assert.equal(state.document.querySelector('[role="dialog"]'), null);
  assert.equal(state.target.querySelectorAll('section[role="region"]').length, 1);
  assert.equal(detail.closest('article[data-studio-card]'), null, '详情替换主内容，不在原卡内拉开阅读面');
  assert.equal(trigger.isConnected, true, '目录保留原入口DOM以恢复浏览位置');
  assert.ok(selectedCard.closest('[hidden],[inert]'), '进入详情后目录退出当前输入层级');
  const overview = detail.querySelector('[data-marketplace-overview]'); assert.ok(overview);
  const technical = detail.querySelector('[data-marketplace-technical]'); assert.ok(technical);
  assert.match(overview.textContent ?? '', /提供设备目录和应用管理入口/u);
  assert.equal(state.target.querySelector('[data-studio-scene]'), null);
  assert.equal([...detail.querySelectorAll('button')].some((button) => button.textContent?.includes('功能演示')), false);
  assert.equal(detail.querySelector('[data-studio-cover]') === detailCover, true, '正文与同屏资料共享同资源真实封面');
  assert.match(technical.textContent ?? '', /studio_device/u);
  assert.equal(detail.querySelector('[role="tab"],[role="tabpanel"]'), null, '正文和资料直接同屏阅读');
  assert.equal(detail.getAttribute('aria-label'), '设备管理插件 详情');
  await click(named(detail, '返回市场目录'));
  assert.equal(detail.isConnected, false);
  assert.equal(state.document.activeElement === trigger, true);
  assert.equal(selectedCard.closest('[hidden],[inert]'), null);
  await click(previewTrigger);
  const previewDetail = inspection(state.target, '设备管理插件');
  assert.equal(previewDetail.getAttribute('aria-label'), '设备管理插件 详情');
  assert.equal(previewDetail.querySelector('[data-studio-cover]')?.getAttribute('data-studio-cover-key'),
    catalogueCover.getAttribute('data-studio-cover-key'), '媒体入口仍对应同一来源和版本的资源');
  await click(named(previewDetail, '返回市场目录'));
  assert.equal(previewDetail.isConnected, false);
  assert.equal(state.document.activeElement === previewTrigger, true, '从媒体进入时返回本次预览按钮');
  assert.equal(previewTrigger.isConnected, true);
  assert.equal(selectedCard.closest('[hidden],[inert]'), null);
  assert.deepEqual(state.queries.map((query) => query.toString()), originalQueries);
  assert.equal(state.writes(), 0);
  assert.equal(state.network(), 0);
});

test('返回目录后查看另一资源不串资料，默认封面不注入假截图和业务写入', async (unit) => {
  const state = await fixture(unit);
  const originalQueries = state.queries.map((query) => query.toString());
  await click(named(state.target, '卡片'));
  const toolCard = card(state.target, '日志导出工具');
  const resourceCards = [...state.target.querySelectorAll('article[data-studio-card]')];
  assert.equal(resourceCards.length, entries.length);
  assert.ok(resourceCards.every((resource) => resource.querySelector('[data-studio-cover-key]')),
    '资源展示保留真实身份关联，不注入历史截图或虚构发行资料');
  assert.ok(resourceCards.every((resource) => !resource.querySelector('img')), '没有正式媒体字段时不伪造预览图片');
  for (const entry of entries) {
    const resource = card(state.target, entry.name);
    const names = resource.querySelectorAll('[data-resource-title]');
    assert.equal(names.length, 1, '每条资源只保留一处完整身份名称');
    assert.equal(names[0]?.textContent, entry.name);
  }
  const toolCover = toolCard.querySelector('[data-studio-cover-key]'); assert.ok(toolCover);
  const coverIdentity = toolCover.getAttribute('data-studio-cover-key'); assert.ok(coverIdentity);
  await click(named(toolCard, '查看 日志导出工具 详情'));
  const toolDetail = inspection(state.target, '日志导出工具');
  const compactCover = toolDetail.querySelector('[data-studio-cover-key]'); assert.ok(compactCover);
  assert.equal(compactCover.getAttribute('data-studio-cover-key'), coverIdentity);
  assert.equal(compactCover.querySelector('img'), null, '进入详情不编造目录没有提供的图片');
  assert.equal(state.target.querySelectorAll('section[role="region"]').length, 1);
  assert.match(toolDetail.textContent ?? '', /根据选择的日志范围导出文件/u);
  assert.equal(toolDetail.querySelector('[data-studio-scene]'), null);
  await click(named(toolDetail, '返回市场目录'));
  await click(named(state.target, '查看 设备管理插件 详情'));
  const detail = inspection(state.target, '设备管理插件');
  const deviceCover = detail.querySelector('[data-studio-cover-key]'); assert.ok(deviceCover);
  assert.notEqual(deviceCover.getAttribute('data-studio-cover-key'), coverIdentity, '不同资源不能沿用上一条身份');
  assert.equal(toolDetail.isConnected, false);
  assert.equal(state.target.querySelectorAll('section[role="region"]').length, 1);
  assert.match(detail.textContent ?? '', /提供设备目录和应用管理入口/u);
  assert.equal((detail.textContent ?? '').includes('日志导出工具'), false);
  await click(named(detail, '返回市场目录'));
  assert.equal(state.target.querySelector('section[role="region"]'), null);
  assert.equal(toolCard, card(state.target, '日志导出工具'));
  assert.equal(toolCover.getAttribute('data-studio-cover-key'), coverIdentity);
  assert.equal(state.target.querySelector('[data-studio-scene]'), null);
  assert.deepEqual(state.queries.map((query) => query.toString()), originalQueries);
  assert.equal(state.writes(), 0);
  assert.equal(state.network(), 0);
});

test('主内容详情返回后保留搜索查询、筛选和目录滚动位置', async (unit) => {
  const state = await fixture(unit);
  const search = state.target.querySelector<HTMLInputElement>('input[aria-label="搜索市场"]');
  assert.ok(search);
  await type(search, '保留的资源查找');
  await state.settleCatalog();
  const navigation = state.target.querySelector('[aria-label="市场导航"]'); assert.ok(navigation);
  await click(named(navigation, '插件')); await state.settleCatalog();
  const originalQueries = state.queries.map((query) => query.toString());
  await click(named(state.target, '卡片'));
  const deviceCard = card(state.target, '设备管理插件');
  const catalogue = state.target.querySelector('[data-marketplace-catalogue]'); assert.ok(catalogue);
  const viewport = state.target.querySelector<HTMLElement>('[data-marketplace-scroll]'); assert.ok(viewport);
  viewport.scrollTop = 184;
  const title = named(deviceCard, '查看 设备管理插件 详情');
  await click(title);
  const detail = inspection(state.target, '设备管理插件');
  await click(named(detail, '返回市场目录'));
  assert.equal(detail.isConnected, false);
  assert.equal(deviceCard.closest('[hidden],[inert]'), null);
  assert.equal(viewport.scrollTop, 184, '返回恢复同一结果区的真实滚动位置');
  assert.equal(state.document.activeElement, title);
  assert.equal(state.document.querySelector('[role="dialog"]'), null);
  assert.equal(search.value, '保留的资源查找');
  assert.equal(named(navigation, '插件').getAttribute('data-current'), 'true');
  assert.deepEqual(state.queries.map((query) => query.toString()), originalQueries);
  assert.equal(state.writes(), 0);
  assert.equal(state.network(), 0);
});

test('条目安装入口先进入同资源详情核对，确认前不执行安装写入', async (unit) => {
  const state = await fixture(unit);
  await click(named(state.target, '卡片'));
  const selectedCard = card(state.target, '设备管理插件');
  const install = named(selectedCard, '安装');
  assert.equal(install.isConnected, true, '安装入口必须来自当前目录');
  assert.equal(install.disabled, false, `合法条目的安装入口应可点击：${install.title || selectedCard.textContent}`);
  const originalQueries = state.queries.map((query) => query.toString());
  await click(install);
  assert.equal(selectedCard, card(state.target, '设备管理插件'), '点击安装保留所属条目，不应持有旧DOM');
  const detail = inspection(state.target, '设备管理插件');
  assert.equal(detail.closest('article'), null);
  assert.equal(named(detail, '确认安装').disabled, false);
  assert.equal(state.writes(), 0);
  await click(named(detail, '返回市场目录'));
  assert.equal(detail.isConnected, false);
  assert.equal(state.document.activeElement, install);
  assert.deepEqual(state.queries.map((query) => query.toString()), originalQueries);
  assert.equal(state.writes(), 0);
  assert.equal(state.network(), 0);
});

test('发现页已安装插件从管理进入同资源详情并返原按钮，保留查询目录且不提交安装或启停', async (unit) => {
  const plugin = entries[0]; assert.ok(plugin);
  // 该条目声明旧格式 browser 包，安装身份由 packages 的 id 与 kind 匹配，不由完整发行版目录推断。
  const local: PackageInfo = {
    id: plugin.id, kind: 'browser', version: plugin.version, entry_path: 'plugin.json',
    runtime: 'browser', installed_at: 1,
  };
  const state = await fixture(unit, false, [], [local]);
  const search = state.target.querySelector<HTMLInputElement>('input[aria-label="搜索市场"]'); assert.ok(search);
  await type(search, '设备'); await state.settleCatalog();
  const navigation = state.target.querySelector('[aria-label="市场导航"]'); assert.ok(navigation);
  await click(named(navigation, '插件')); await state.settleCatalog();
  const selected = named(state.target, `选择 ${plugin.name}`).closest('article[data-studio-card]');
  assert.ok(selected);
  const catalogue = state.target.querySelector('[data-marketplace-catalogue]'); assert.ok(catalogue);
  const manage = named(selected, `管理 ${plugin.name}`);
  assert.equal(manage.disabled, false);
  const queries = state.queries.map((query) => query.toString());
  await click(manage);
  const detail = inspection(state.target, plugin.name);
  assert.match(detail.textContent ?? '', /提供设备目录和应用管理入口/u);
  assert.equal(detail.querySelector('header [data-resource-title]')?.textContent, plugin.name);
  assert.equal(detail.querySelector('header p')?.textContent, `v${local.version}`);
  assert.equal(detail.querySelector('[aria-label="安装版本核对"]'), null, '管理入口不直接进入安装确认');
  assert.equal(selected.isConnected, true);
  assert.ok(selected.closest('[hidden],[inert]'));
  assert.equal(state.writes(), 0);
  await click(named(detail, '返回市场目录'));
  assert.equal(detail.isConnected, false);
  assert.equal(state.document.activeElement === manage, true, '关闭管理详情返回本次真实管理按钮');
  assert.equal(manage.isConnected, true);
  assert.equal(named(state.target, `选择 ${plugin.name}`).closest('article[data-studio-card]') === selected, true);
  assert.equal(state.target.querySelector('[data-marketplace-catalogue]') === catalogue, true);
  assert.equal(selected.closest('[hidden],[inert]'), null);
  assert.equal(search.value, '设备');
  assert.equal(named(navigation, '插件').getAttribute('data-current'), 'true');
  assert.deepEqual(state.queries.map((query) => query.toString()), queries);
  assert.equal(state.writes(), 0, '打开和关闭管理详情不触发安装、下载或启停写入');
  assert.equal(state.network(), 0);
});

test('随附目录不重复用途副标题，详情分开保留作者资料与错误且零写入', async (unit) => {
  const summaryTitle = '随附设备资料插件';
  const summary = '读取设备目录与应用版本，并按当前选择生成设备资料清单。';
  const legacyTitle = '旧版随附命令插件';
  const errorTitle = '随附报告整理插件';
  const errorSummary = '汇总采样报告并整理到用户选择的目录。';
  const error = '本次报告目录不可读取，请检查所选路径后重试。';
  const generic = '官方随附能力，按当前偏好启用；停用后仍可从恢复入口重新启用。';
  const bundled: readonly JsonValue[] = [
    { id: 'bundled.summary_device', title: summaryTitle, version: '1.0.0', phase: 'loaded',
      error: null, source: 'bundled', summary },
    { id: 'bundled.summary_legacy', title: legacyTitle, version: '1.0.0', phase: 'loaded',
      error: null, source: 'bundled' },
    { id: 'bundled.summary_report', title: errorTitle, version: '1.0.0', phase: 'loaded',
      error, source: 'bundled', summary: errorSummary },
  ];
  const state = await fixture(unit, false, [], [], bundled);
  const workspace = state.target.querySelector('nav[aria-label="市场工作区"]'); assert.ok(workspace);
  const installed = [...workspace.querySelectorAll<HTMLButtonElement>('button')]
    .find((button) => button.textContent?.trim().startsWith('已安装'));
  assert.ok(installed);
  await click(installed); await state.settleCatalog();
  await click(named(state.target, '卡片'));
  const describedCard = card(state.target, summaryTitle);
  const legacyCard = card(state.target, legacyTitle);
  const errorCard = card(state.target, errorTitle);
  assert.equal(state.target.querySelectorAll('article[data-studio-card]').length, 3);
  assert.equal(describedCard.textContent?.includes(summary), false, '目录不再强制追加用途副标题，原简介在详情保留');
  assert.equal(describedCard.textContent?.includes(generic), false);
  assert.equal(legacyCard.textContent?.includes(generic), false, '旧记录没有简介时不补重复的宿主泛说明');
  assert.equal(legacyCard.textContent?.includes(summary), false, '缺资料条目不能借用其他插件简介');
  const metadataWarnings = /元数据不完整|缺少有效资源摘要/u;
  assert.ok([...legacyCard.querySelectorAll('[role="alert"],[role="status"]')]
    .every((message) => !metadataWarnings.test(message.textContent ?? '')), '缺简介的随附条目不是安装故障');
  assert.equal(errorCard.textContent?.includes(error), true, '真实错误优先保留，不能被正常简介覆盖');
  assert.equal([...errorCard.querySelectorAll('[role="alert"]')].some((message) => message.textContent === error), true, '当前错误作为独立反馈呈现');
  assert.equal(errorCard.textContent?.includes(errorSummary), false);
  assert.equal(errorCard.textContent?.includes(generic), false);
  assert.equal(state.writes(), 0);
  await click(named(describedCard, `查看 ${summaryTitle} 详情`));
  const detail = inspection(state.target, summaryTitle);
  assert.equal(detail.textContent?.includes(summary), true, '详情保留同一资源的完整真实简介');
  assert.equal(detail.textContent?.includes(generic), false);
  assert.equal(detail.textContent?.includes(error), false);
  assert.equal(state.writes(), 0);
  await click(named(detail, '返回市场目录'));
  assert.equal(card(state.target, summaryTitle) === describedCard, true);
  await click(named(legacyCard, `查看 ${legacyTitle} 详情`));
  const legacyDetail = inspection(state.target, legacyTitle);
  assert.ok([...legacyDetail.querySelectorAll('[role="alert"],[role="status"]')]
    .every((message) => !metadataWarnings.test(message.textContent ?? '')), '已装随附概览不把缺摘要提升成主警告');
  assert.equal(state.writes(), 0);
  await click(named(legacyDetail, '返回市场目录'));
  assert.equal(card(state.target, legacyTitle) === legacyCard, true);
  await click(named(errorCard, `查看 ${errorTitle} 详情`));
  const errorDetail = inspection(state.target, errorTitle);
  assert.equal(errorDetail.textContent?.includes(error), true, '错误条目详情也保留当前真实失败资料');
  assert.equal([...errorDetail.querySelectorAll('[role="alert"]')].some((message) => message.textContent === error), true, '错误独立呈现，不替换作者正文');
  assert.equal(errorDetail.textContent?.includes(errorSummary), true, '当前错误不覆盖作者摘要');
  assert.equal(errorDetail.textContent?.includes(summary), false);
  const technical = errorDetail.querySelector('[data-marketplace-technical]'); assert.ok(technical);
  const overview = errorDetail.querySelector('[data-marketplace-overview]'); assert.ok(overview);
  assert.equal(overview.textContent?.includes(errorSummary), true, '真实作者摘要在正文回退时保留');
  assert.equal(technical.textContent?.includes(errorSummary), false, '同屏技术资料不重复已经显示的作者摘要');
  assert.equal(technical.textContent?.includes('bundled_error'), false, '内部错误字段不列入插件技术资料');
  assert.equal(technical.textContent?.includes(error), false, '错误留在所属反馈位置，不作为插件资料重复出现');
  await click(named(errorDetail, '返回市场目录'));
  assert.equal(card(state.target, errorTitle) === errorCard, true);
  await click(named(state.target, '切回旧版'));
  await state.settleCatalog();
  const classicCard = named(state.target, `查看 ${errorTitle} 详情`).closest('article'); assert.ok(classicCard);
  assert.equal(classicCard.textContent?.includes(errorSummary), true, '经典回退仍能读取作者摘要');
  assert.equal([...classicCard.querySelectorAll('[role="alert"]')].some((message) => message.textContent === error), true, '经典回退保留同一真实错误');
  await click(named(classicCard, `查看 ${errorTitle} 详情`));
  const classicDetail = state.document.querySelector('[role="dialog"]'); assert.ok(classicDetail);
  assert.equal(classicDetail.textContent?.includes(errorSummary), true);
  assert.equal([...classicDetail.querySelectorAll('[role="alert"]')].some((message) => message.textContent === error), true);
  assert.equal(classicDetail.textContent?.includes('bundled_error'), false);
  assert.equal(state.writes(), 0, '读取目录、查看简介与往返详情不提交安装或启停操作');
  assert.equal(state.network(), 0);
});

test('市场对随附与第三方统一缺图呈现，不注入专属图形、演示或用途副标题', async (unit) => {
  const state = await fixture(unit, true);
  const render = state.renderComponent;
  assert.ok(render);
  const { StudioCard } = await import('../plugins/marketplace/src/workbench/studio/card.tsx');
  const { StudioInspector } = await import('../plugins/marketplace/src/workbench/studio/inspector.tsx');
  const original = entries[0]; assert.ok(original);
  let writes = 0, opens = 0;
  const callbacks = {
    busy: false, onDetail: () => { opens++; }, onPreviewDetail: () => { opens++; },
    onInstall: () => { writes++; }, onDownload: () => { writes++; },
    onRemove: () => { writes++; }, onConfigure: () => { writes++; },
  };
  let defaultIcon = '';
  for (const id of ['deviceforge_ai', 'deviceforge_automation', 'deviceforge_frida', 'deviceforge_files', 'deviceforge_devices', 'deviceforge_performance', 'third_party']) {
    const entry = { ...original, id, name: `${id} 性能设备日志`, details: { bundled: id !== 'third_party' } };
    const before = structuredClone(entry);
    await render(createElement(StudioCard, { ...callbacks, entry }));
    const media = state.target.querySelector('[data-marketplace-media="default"]'); assert.ok(media);
    const icon = media.querySelector('[data-marketplace-default-icon] svg'); assert.ok(icon);
    if (!defaultIcon) defaultIcon = icon.outerHTML;
    assert.equal(icon.outerHTML, defaultIcon, '名称、关键词和随附ID不决定另一套默认图');
    assert.equal(media.querySelectorAll('img,image,canvas,video').length, 0);
    assert.equal(media.textContent, '');
    assert.equal(state.target.textContent?.includes(entry.summary), false);
    assert.equal(state.target.querySelectorAll('[data-ai-example-mode],[data-studio-scene],[data-plugin-preview]').length, 0);
    await click(named(state.target, `打开 ${entry.name} 详情`));
    assert.deepEqual(entry, before, '通用呈现不修改插件作者的资料');
  }
  assert.equal(opens, 7);
  const entry = { ...original, id: 'deviceforge_ai', details: { bundled: true } };
  await render(createElement(StudioInspector, {
    entry, installed: { version: entry.version }, bundledEnabled: true, busy: false,
    onClose: () => { opens++; }, onDownload: () => { writes++; }, onInstall: () => { writes++; },
    onSetEnabled: () => { writes++; },
  }));
  const detail = inspection(state.target, entry.name);
  assert.equal(detail.querySelectorAll('[data-ai-example-mode],[data-studio-scene],[data-plugin-preview]').length, 0);
  assert.equal(detail.querySelectorAll('[data-marketplace-media="default"]').length, 1);
  const overview = detail.querySelector('[data-marketplace-overview]'); assert.ok(overview);
  const technical = detail.querySelector('[data-marketplace-technical]'); assert.ok(technical);
  assert.equal(overview.querySelectorAll('dl').length, 0, '作者正文内不重复技术资料表');
  assert.equal((overview.textContent ?? '').split(entry.description).length - 1, 1, '正文区只呈现一次作者正文');
  assert.equal(overview.textContent?.includes(entry.summary), false, '作者摘要不追加到已提供的完整正文后');
  assert.ok(detail.querySelector('[role="switch"]'));
  assert.equal(detail.querySelector('[role="tab"],[role="tabpanel"]'), null);
  assert.ok(technical.querySelector('dl'), '真实技术资料与作者正文同屏可读');
  assert.match(technical.textContent ?? '', /deviceforge_ai/u);
  assert.equal(technical.textContent?.includes(entry.summary), true, '作者摘要仍可在资料中查阅');
  assert.equal(writes, 0);
  assert.equal(state.network(), 0);
  assert.equal(state.writes(), 0);
});

test('新卡片安装、更新和下载只触发各自回调，阻断与旧清理告警仍可见', async (unit) => {
  const state = await fixture(unit, true);
  const render = state.renderComponent;
  assert.ok(render);
  const { StudioCard } = await import('../plugins/marketplace/src/workbench/studio/card.tsx');
  const plugin = entries[0], tool = entries[1];
  assert.ok(plugin && tool);
  const installedFrom: HTMLButtonElement[] = [];
  let downloads = 0, details = 0, previews = 0;
  const callbacks = {
    busy: false,
    onDetail: () => { details++; }, onPreviewDetail: () => { previews++; },
    onInstall: (button: HTMLButtonElement) => { installedFrom.push(button); },
    onDownload: () => { downloads++; }, onRemove: () => {}, onConfigure: () => {},
  };
  await render(createElement(StudioCard, { ...callbacks, entry: plugin }));
  const install = named(state.target, '安装');
  await click(install);
  assert.deepEqual(installedFrom, [install]);
  assert.equal(install instanceof state.browser.window.HTMLButtonElement, true);
  assert.equal(downloads, 0);
  assert.equal(details, 0);
  assert.equal(previews, 0);
  await render(createElement(StudioCard, { ...callbacks, entry: tool }));
  await click(named(state.target, '下载'));
  assert.equal(downloads, 1);
  assert.equal(installedFrom.length, 1);
  assert.equal(details, 0);
  assert.equal(previews, 0);
  await render(createElement(StudioCard, { ...callbacks, entry: plugin, installed: { version: '0.9.0' } }));
  assert.equal(state.target.querySelector('[data-marketplace-card-version]')?.textContent, 'v0.9.0', '版本Tag显示实际安装版本，更新目标由更新入口明确');
  const update = named(state.target, `更新 ${plugin.name} 至 v${plugin.version}`);
  assert.equal(update.textContent?.trim(), '更新');
  await click(update);
  assert.deepEqual(installedFrom, [install, update]);
  assert.equal(downloads, 1);
  assert.equal(details, 0);
  assert.equal(previews, 0);
  await render(createElement(StudioCard, {
    ...callbacks, entry: { ...plugin, metadataIssues: ['缺少必要字段'] }, cleanupWarning: true,
  }));
  const blocked = named(state.target, '安装');
  assert.equal(blocked.disabled, true);
  const statuses = [...state.target.querySelectorAll('[role="status"]')].map((item) => item.textContent ?? '').join(' ');
  assert.match(statuses, /元数据不完整/u);
  assert.match(statuses, /上次组件操作告警/u);
  await click(blocked);
  assert.equal(installedFrom.length, 2);
  assert.equal(state.network(), 0);
});

test('发现页已装随附资源不误报安装摘要，真实更新阻断与客户端失败仍各自保留', async (unit) => {
  const state = await fixture(unit, true);
  const render = state.renderComponent; assert.ok(render);
  const { StudioCard } = await import('../plugins/marketplace/src/workbench/studio/card.tsx');
  const original = entries[0]; assert.ok(original);
  const bundled = { ...original, details: { ...original.details, bundled: true } };
  delete bundled.resource_id;
  let manages = 0, installs = 0, unrelated = 0;
  const callbacks = {
    busy: false, onManage: () => { manages++; }, onInstall: () => { installs++; },
    onDetail: () => { unrelated++; }, onPreviewDetail: () => { unrelated++; },
    onDownload: () => { unrelated++; }, onRemove: () => { unrelated++; }, onConfigure: () => { unrelated++; },
  };
  const messages = () => [...state.target.querySelectorAll('[role="status"],[role="alert"]')]
    .map((item) => item.textContent ?? '').join(' ');
  await render(createElement(StudioCard, {
    ...callbacks, entry: bundled, installed: { version: bundled.version }, cleanupWarning: true,
    clientState: { phase: 'failed', message: '本次客户端启动失败' },
  }));
  assert.doesNotMatch(messages(), /缺少有效资源摘要|元数据不完整/u, '仅管理随附资源不要求独立安装摘要');
  assert.match(messages(), /上次组件操作告警/u);
  assert.match(messages(), /本次客户端启动失败/u, '展示修正不覆盖当前真实失败');
  const manage = named(state.target, `管理 ${bundled.name}`);
  assert.equal(manage.disabled, false);
  await click(manage);
  assert.deepEqual([manages, installs, unrelated], [1, 0, 0]);
  await render(createElement(StudioCard, { ...callbacks, entry: bundled }));
  const install = named(state.target, '安装');
  assert.equal(install.disabled, true);
  assert.match(messages(), /缺少有效资源摘要/u, '确需安装仍保留原阻断');
  await click(install);
  await render(createElement(StudioCard, { ...callbacks, entry: bundled, installed: { version: '0.9.0' } }));
  const update = named(state.target, `更新 ${bundled.name} 至 v${bundled.version}`);
  assert.equal(update.disabled, true);
  assert.match(messages(), /缺少有效资源摘要/u, '确需更新仍保留原阻断');
  assert.equal(named(state.target, `管理 ${bundled.name}`).disabled, false);
  await click(update);
  assert.deepEqual([manages, installs, unrelated], [1, 0, 0]);
  assert.equal(state.writes(), 0); assert.equal(state.network(), 0);
});

test('卡片Switch只启停并保留已确认值，忙碌与未知不会伪造状态或露出低频管理动作', async (unit) => {
  const state = await fixture(unit, true);
  const render = state.renderComponent; assert.ok(render);
  const { StudioCard } = await import('../plugins/marketplace/src/workbench/studio/card.tsx');
  const plugin = entries[0]; assert.ok(plugin);
  const release: PluginInstallation = {
    id: plugin.id, name: plugin.name, version: plugin.version, revision: 'c'.repeat(64), enabled: true,
    status: 'enabled', summary: plugin.summary, description: plugin.description,
    components: [{ id: plugin.id, kind: 'browser', version: plugin.version,
      revision: 'd'.repeat(64), entryPath: 'plugin.json', entryUrl: null }],
  };
  const enabled: boolean[] = [];
  let configured = 0, removed = 0, unrelated = 0, checked = 0, managed = 0, updated = 0;
  const properties = {
    entry: plugin, installed: { version: plugin.version }, installedTab: true, installation: release,
    browserStatus: { phase: 'missing' as const, canActivate: true }, busy: false,
    onDetail: () => { unrelated++; }, onPreviewDetail: () => { unrelated++; },
    onManage: () => { managed++; }, onInstall: () => { updated++; }, onDownload: () => { unrelated++; },
    onSetEnabled: (value: boolean) => { enabled.push(value); },
    onConfigure: () => { configured++; }, onRemove: () => { removed++; },
    onCheckState: () => { checked++; },
  };
  await render(createElement(StudioCard, properties));
  const selectedCard = card(state.target, plugin.name);
  const actions = selectedCard.querySelector<HTMLElement>('[data-marketplace-card-actions]'); assert.ok(actions);
  assert.equal(actions.getAttribute('aria-label'), `${plugin.name} 操作`);
  const toggle = named(selectedCard, `启用 ${plugin.name}`);
  assert.equal(actions.contains(toggle), true, '启停入口属于当前插件的独立操作区');
  assert.equal(toggle.getAttribute('role'), 'switch');
  assert.equal(toggle.getAttribute('aria-checked'), 'true');
  assert.equal(selectedCard.querySelector('button[aria-label^="配置 "],button[aria-label^="卸载 "],button[aria-label^="更多 "]'), null);
  await click(toggle);
  assert.deepEqual(enabled, [false]);
  assert.equal(toggle.getAttribute('aria-checked'), 'true', '请求尚未确认，不提前把开关滑到关闭');
  assert.deepEqual([configured, removed, unrelated], [0, 0, 0], '启停不能继续冒泡为详情或其它管理动作');
  assert.deepEqual([managed, updated], [0, 0]);
  await click(named(actions, `管理 ${plugin.name}`));
  assert.equal(managed, 1);
  assert.deepEqual(enabled, [false], '查看管理详情不提交启停');
  assert.equal(updated, 0);
  await render(createElement(StudioCard, {
    ...properties, installation: { ...release, enabled: false }, enablePending: true, enablePrevious: true,
  }));
  const waiting = named(selectedCard, `启用 ${plugin.name}`);
  assert.equal(waiting.disabled, true);
  assert.equal(waiting.getAttribute('aria-checked'), 'true');
  assert.equal(waiting.getAttribute('aria-busy'), 'true');
  await click(waiting);
  assert.deepEqual(enabled, [false]);
  await render(createElement(StudioCard, { ...properties, installation: { ...release, enabled: false } }));
  assert.equal(named(selectedCard, `启用 ${plugin.name}`).getAttribute('aria-checked'), 'false');
  await render(createElement(StudioCard, {
    ...properties, installed: { version: '0.9.0' },
    installation: { ...release, version: '0.9.0', enabled: false },
  }));
  const update = named(selectedCard, `更新 ${plugin.name} 至 v${plugin.version}`);
  assert.equal(update.closest('[data-marketplace-card-actions]')?.getAttribute('aria-label'), `${plugin.name} 操作`);
  await click(update);
  assert.deepEqual([managed, updated, checked], [1, 1, 0], '更新只交给当前插件的更新入口');
  assert.deepEqual(enabled, [false], '更新不改变开关或提交启停');
  await render(createElement(StudioCard, { ...properties, enableUnknown: true, enablePrevious: true }));
  assert.equal(selectedCard.querySelector('[role="switch"]'), null, '未确认结果不能继续呈现已知启停值');
  assert.equal((selectedCard.textContent ?? '').match(/未确认/gu)?.length, 1, '未知状态只在卡片身份区标注一次');
  assert.doesNotMatch(selectedCard.textContent ?? '', /待确认|启停结果待确认/u);
  const check = named(selectedCard, `检查 ${plugin.name} 状态`);
  assert.equal(check.textContent?.trim(), '检查状态');
  assert.equal(check.closest('[data-marketplace-card-actions]')?.getAttribute('aria-label'), `${plugin.name} 操作`);
  await click(check);
  assert.equal(checked, 1);
  assert.deepEqual([managed, updated], [1, 1], '核对状态不进入详情或更新');
  assert.deepEqual(enabled, [false], '检查状态不能再次提交启停请求');
  await click(named(selectedCard, `管理 ${plugin.name}`));
  assert.deepEqual([managed, updated, checked], [2, 1, 1]);
  assert.deepEqual(enabled, [false], '未知状态下仍可查看详情，不附带启停或核对');
  await render(createElement(StudioCard, {
    ...properties, installation: undefined, browserStatus: undefined,
    entry: { ...plugin, metadataIssues: ['本地元数据尚未补齐'] },
  }));
  assert.equal(selectedCard.querySelector('[role="switch"]'), null,
    '普通安装包没有确认启用状态时，不伪造启停入口');
  assert.equal(selectedCard.querySelector('button[aria-label^="配置 "],button[aria-label^="卸载 "]'), null);
  await render(createElement(StudioCard, { ...properties, onSetEnabled: undefined }));
  assert.equal(selectedCard.querySelector('[role="switch"]'), null, '永久无启停能力也不显示一个关闭开关');
  assert.deepEqual([configured, removed, unrelated], [0, 0, 0]);
  assert.deepEqual([managed, updated, checked], [2, 1, 1]);
  assert.equal(state.writes(), 0); assert.equal(state.network(), 0);
});

test('配置、依赖、调试与卸载仅在详情提供，回调隔离且保留忙碌和安装能力限制', async (unit) => {
  const state = await fixture(unit, true);
  const render = state.renderComponent; assert.ok(render);
  const { StudioInspector } = await import('../plugins/marketplace/src/workbench/studio/inspector.tsx');
  const plugin = entries[0]; assert.ok(plugin);
  let configured = 0, dependencies = 0, debugged = 0, retried = 0, removed = 0, unrelated = 0;
  const properties = {
    entry: plugin, installed: { version: plugin.version }, busy: false,
    configureAvailable: true, removable: true,
    browserStatus: { phase: 'missing' as const, canActivate: true },
    onClose: () => { unrelated++; }, onDownload: () => { unrelated++; }, onInstall: () => { unrelated++; },
    onConfigure: () => { configured++; }, onDependencies: () => { dependencies++; },
    onDebug: () => { debugged++; },
    onRetryBrowser: () => { retried++; }, onRemove: () => { removed++; },
  };
  await render(createElement(StudioInspector, properties));
  const detail = inspection(state.target, plugin.name);
  assert.equal(detail.closest('article'), null);
  await click(named(detail, `配置 ${plugin.name}`));
  assert.deepEqual([configured, dependencies, debugged, retried, removed, unrelated], [1, 0, 0, 0, 0, 0]);
  await click(named(detail, '管理依赖'));
  assert.deepEqual([configured, dependencies, debugged, retried, removed, unrelated], [1, 1, 0, 0, 0, 0]);
  await click(named(detail, '调试'));
  assert.deepEqual([configured, dependencies, debugged, retried, removed, unrelated], [1, 1, 1, 0, 0, 0]);
  await click(named(detail, '启用本客户端'));
  assert.deepEqual([configured, dependencies, debugged, retried, removed, unrelated], [1, 1, 1, 1, 0, 0]);
  await click(named(detail, `卸载 ${plugin.name}`));
  assert.deepEqual([configured, dependencies, debugged, retried, removed, unrelated], [1, 1, 1, 1, 1, 0]);
  await render(createElement(StudioInspector, { ...properties, busy: true, removeDisabled: true }));
  for (const label of [`配置 ${plugin.name}`, '管理依赖', '调试', '启用本客户端', `卸载 ${plugin.name}`]) {
    const action = named(detail, label);
    assert.equal(action.disabled, true);
    await click(action);
  }
  assert.deepEqual([configured, dependencies, debugged, retried, removed, unrelated], [1, 1, 1, 1, 1, 0]);
  await render(createElement(StudioInspector, { ...properties, removeDisabled: true }));
  assert.equal(named(detail, `配置 ${plugin.name}`).disabled, false, '卸载限制不能扩大为配置禁用');
  assert.equal(named(detail, '管理依赖').disabled, false, '卸载限制不能扩大为依赖管理禁用');
  assert.equal(named(detail, '调试').disabled, false, '卸载限制不能扩大为独立调试禁用');
  assert.equal(named(detail, `卸载 ${plugin.name}`).disabled, true);
  await render(createElement(StudioInspector, { ...properties, configureAvailable: false, removable: false }));
  assert.equal(detail.querySelector('button[aria-label^="配置 "],button[aria-label^="卸载 "]'), null);
  assert.equal(named(detail, '管理依赖').disabled, false, '无配置能力不影响真实依赖入口');
  assert.equal(named(detail, '调试').disabled, false, '无配置能力不影响真实调试入口');
  const stopBuiltin = named(detail, `停用 ${plugin.name}`);
  assert.equal(stopBuiltin.textContent?.trim(), '停用宿主插件');
  await click(stopBuiltin);
  assert.equal(removed, 2, '不可卸载的宿主插件仍保留合法停用回调');
  await render(createElement(StudioInspector, { ...properties, configureAvailable: false, removable: false, removeDisabled: true }));
  assert.equal(named(detail, `停用 ${plugin.name}`).disabled, true);
  await click(named(detail, `停用 ${plugin.name}`));
  assert.equal(removed, 2, '停用宿主同样遵守removeDisabled');
  await render(createElement(StudioInspector, {
    ...properties, configureAvailable: false, removable: false, onRemove: undefined,
    entry: { ...plugin, details: { ...plugin.details, bundled: true } },
  }));
  assert.equal(detail.querySelector('button[aria-label^="配置 "],button[aria-label^="卸载 "],button[aria-label^="停用 "]'), null);
  assert.equal(named(detail, '管理依赖').disabled, false, '随附安装限制不移除真实依赖能力');
  assert.equal(named(detail, '调试').disabled, false);
  await render(createElement(StudioInspector, { ...properties, configureAvailable: false, removable: false, onRemove: undefined }));
  assert.equal(detail.querySelector('button[aria-label^="配置 "],button[aria-label^="卸载 "],button[aria-label^="停用 "]'), null);
  assert.equal(named(detail, '启用本客户端').disabled, false, '缺少移除回调不影响独立客户端操作');
  const withoutManagement = {
    ...properties, configureAvailable: false, removable: false, onConfigure: undefined, onRemove: undefined,
    onDependencies: undefined, onDebug: undefined, onRetryBrowser: undefined, browserStatus: undefined,
  };
  await render(createElement(StudioInspector, withoutManagement));
  assert.equal(detail.querySelector('button[aria-label^="配置 "],button[aria-label^="卸载 "],button[aria-label^="停用 "],[role="switch"]'), null);
  assert.equal([...detail.querySelectorAll('button')].some((button) => ['管理依赖', '调试', '启用本客户端']
    .includes(button.getAttribute('aria-label') ?? button.textContent?.trim() ?? '')), false,
    '没有真实管理能力时不构造无效操作');
  assert.match(detail.textContent ?? '', /此安装方式不提供独立管理入口/u);
  await render(createElement(StudioInspector, {
    ...withoutManagement, entry: { ...plugin, details: { ...plugin.details, bundled: true } },
  }));
  assert.equal(detail.querySelector('button[aria-label^="配置 "],button[aria-label^="卸载 "],button[aria-label^="停用 "],[role="switch"]'), null);
  assert.match(detail.textContent ?? '', /不提供独立配置与卸载/u);
  await render(createElement(StudioInspector, {
    ...properties, onDependencies: undefined, onDebug: undefined,
    browserStatus: undefined,
  }));
  assert.equal([...detail.querySelectorAll('button')].some((button) => ['管理依赖', '调试', '启用本客户端']
    .includes(button.getAttribute('aria-label') ?? button.textContent?.trim() ?? '')), false,
    '没有真实能力时不保留无效依赖、调试或客户端启用入口');
  assert.equal(named(detail, `配置 ${plugin.name}`).disabled, false);
  assert.equal(named(detail, `卸载 ${plugin.name}`).disabled, false);
  assert.deepEqual([configured, dependencies, debugged, retried, removed, unrelated], [1, 1, 1, 1, 2, 0]);
  assert.equal(state.writes(), 0); assert.equal(state.network(), 0);
});

test('更新核对期间真实安装版本或修订变化后必须重新核对，不能沿用旧确认直接提交', async (unit) => {
  const state = await fixture(unit, true);
  const render = state.renderComponent; assert.ok(render);
  const { StudioInspector } = await import('../plugins/marketplace/src/workbench/studio/inspector.tsx');
  const original = entries[0]; assert.ok(original);
  const target = { ...original, version: '2.0.0' };
  const local: PluginInstallation = {
    id: original.id, name: original.name, version: '1.0.0', revision: 'c'.repeat(64), enabled: true,
    status: 'enabled', summary: original.summary, description: original.description, components: [],
  };
  let confirmed = 0;
  const properties = {
    entry: target, installed: { version: local.version }, installation: local,
    installedVersionAtOpen: local.version, installationRevisionAtOpen: local.revision,
    initialPanel: 'update' as const, busy: false,
    onClose: () => {}, onDownload: () => {}, onInstall: () => { confirmed++; },
  };
  await render(createElement(StudioInspector, properties));
  let detail = inspection(state.target, target.name);
  assert.equal(named(detail, '确认更新').disabled, false);
  assert.equal(confirmed, 0);
  const changed = { ...local, version: '1.1.0', revision: 'd'.repeat(64) };
  await render(createElement(StudioInspector, { ...properties, installed: { version: changed.version }, installation: changed }));
  detail = inspection(state.target, target.name);
  assert.equal([...detail.querySelectorAll('button')].some((button) => button.textContent?.trim() === '确认更新'), false);
  assert.match(detail.textContent ?? '', /安装状态已变化，请重新核对当前版本/u);
  assert.match(detail.textContent ?? '', /当前版本 v1\.1\.0/u);
  assert.equal(confirmed, 0);
  await click(named(detail, '重新核对'));
  assert.equal(named(detail, '确认更新').disabled, false);
  assert.equal(confirmed, 0, '重新核对只更新比较快照，不执行安装');
  await render(createElement(StudioInspector, { ...properties, installed: { version: changed.version }, installation: { ...changed, revision: 'e'.repeat(64) } }));
  assert.ok(named(detail, '重新核对'), '同版本的真实修订变化也必须重新核对');
  assert.equal(confirmed, 0);
  await click(named(detail, '重新核对'));
  await click(named(detail, '确认更新'));
  assert.equal(confirmed, 1);
  assert.equal(state.writes(), 0); assert.equal(state.network(), 0);
});

test('取消更新核对返回原身份行按钮，再次打开核对当前安装且确认前不提交', async (unit) => {
  const state = await fixture(unit, true);
  const render = state.renderComponent; assert.ok(render);
  const { StudioInspector } = await import('../plugins/marketplace/src/workbench/studio/inspector.tsx');
  const original = entries[0]; assert.ok(original);
  const target = { ...original, version: '2.0.0' };
  const local: PluginInstallation = {
    id: original.id, name: original.name, version: '1.0.0', revision: 'c'.repeat(64), enabled: true,
    status: 'enabled', summary: original.summary, description: original.description, components: [],
  };
  let confirmed = 0, closed = 0, downloaded = 0;
  const properties = {
    entry: target, installed: { version: local.version }, installation: local,
    initialPanel: 'overview' as const, busy: false,
    onClose: () => { closed++; }, onDownload: () => { downloaded++; }, onInstall: () => { confirmed++; },
  };
  await render(createElement(StudioInspector, properties));
  const detail = inspection(state.target, target.name);
  const detailCover = detail.querySelector('[data-studio-cover]'); assert.ok(detailCover);
  const trigger = detail.querySelector<HTMLButtonElement>('button[data-studio-install-trigger]'); assert.ok(trigger);
  const identityHeader = trigger.closest('header'); assert.ok(identityHeader);
  assert.equal(identityHeader.contains(detailCover), true);
  assert.equal(identityHeader.querySelector('[data-resource-title]')?.textContent, target.name);
  assert.equal(trigger.closest('aside'), null, '更新入口属于当前资源身份区域');
  assert.equal(detail.querySelector('[data-studio-resource-task]'), null, '未开始核对时不预先挂载确认区域');
  assert.equal(trigger.hidden, false);
  const queries = state.queries.map((query) => query.toString());
  await click(trigger);
  const review = detail.querySelector('[aria-label="安装版本核对"]'); assert.ok(review);
  const resourceTask = detail.querySelector('[data-studio-resource-task]'); assert.ok(resourceTask);
  assert.equal(resourceTask.contains(review), true, '核对内容挂载到当前资源详情的确认区域');
  assert.equal(review.closest('aside'), null, '安装确认不归入其他管理动作');
  const management = detail.querySelector(`aside[aria-label="${target.name} 管理"]`);
  if (management) assert.ok(review.compareDocumentPosition(management) & state.browser.window.Node.DOCUMENT_POSITION_FOLLOWING,
    '存在独立管理区时，版本核对在管理动作之前进入阅读顺序');
  assert.equal(detail.querySelector('button[data-studio-install-trigger]') === trigger, true);
  assert.equal(trigger.hidden, true, '核对期间隐藏重复更新入口但保留原按钮DOM');
  const focused = state.document.activeElement;
  assert.ok(focused instanceof state.browser.window.HTMLButtonElement);
  assert.equal(review.contains(focused), true, '展开后焦点交给核对区真实可操作按钮');
  assert.equal(focused.disabled, false);
  assert.equal(focused.closest('[hidden],[inert]'), null);
  assert.equal(detail.querySelector('[data-studio-cover]') === detailCover, true, '展开核对保留左侧同资源封面');
  assert.equal(named(detail, '确认更新').disabled, false);
  assert.deepEqual([confirmed, closed, downloaded], [0, 0, 0]);
  await click(named(detail, '取消'));
  assert.equal(detail.querySelector('[aria-label="安装版本核对"]'), null);
  assert.equal(detail.querySelector('[data-studio-resource-task]'), null, '取消仅移除当前核对区域');
  assert.equal(resourceTask.isConnected, false);
  assert.equal(identityHeader.isConnected, true, '核对区域移除后仍保留原资源身份');
  assert.equal(trigger.closest('header') === identityHeader, true);
  assert.equal(trigger.isConnected, true, '取消保留本资源身份行原操作按钮');
  assert.equal(detail.querySelector('button[data-studio-install-trigger]') === trigger, true);
  assert.equal(trigger.hidden, false, '取消后原更新入口重新可见');
  assert.equal(trigger.closest('[hidden],[inert]'), null);
  assert.equal(state.document.activeElement === trigger, true, '取消后焦点返回原更新按钮');
  assert.equal(inspection(state.target, target.name) === detail, true, '取消核对不关闭详情');
  assert.equal(detail.querySelector('[data-studio-cover]') === detailCover, true, '取消核对不重建左侧封面');
  assert.deepEqual([confirmed, closed, downloaded], [0, 0, 0]);
  const changed = { ...local, version: '1.1.0', revision: 'd'.repeat(64) };
  await render(createElement(StudioInspector, { ...properties, installed: { version: changed.version }, installation: changed }));
  assert.equal(detail.querySelector('button[data-studio-install-trigger]') === trigger, true);
  await click(trigger);
  const reopenedReview = detail.querySelector('[aria-label="安装版本核对"]'); assert.ok(reopenedReview);
  assert.equal(reopenedReview === review, false, '重新打开只新建本次核对，不复用已取消的比较区域');
  assert.equal(trigger.closest('header') === identityHeader, true);
  assert.equal(trigger.hidden, true);
  assert.equal(detail.querySelector('[data-studio-cover]') === detailCover, true);
  const versionSnapshot = reopenedReview.querySelector('[data-version-snapshot]'); assert.ok(versionSnapshot);
  assert.match(versionSnapshot.textContent ?? '', /当前安装/u);
  assert.match(versionSnapshot.textContent ?? '', /v1\.1\.0/u);
  assert.match(identityHeader.textContent ?? '', /v1\.1\.0/u, '资源身份保留当前真实安装版本');
  assert.equal(named(detail, '确认更新').disabled, false, '重新打开以当前版本与修订建立新的核对快照');
  assert.equal([...detail.querySelectorAll('button')].some((button) => button.textContent?.trim() === '重新核对'), false);
  assert.deepEqual([confirmed, closed, downloaded], [0, 0, 0], '重新打开不等于确认更新');
  const confirm = named(detail, '确认更新');
  await act(async () => {
    confirm.focus();
    confirm.dispatchEvent(new state.browser.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  assert.equal(detail.querySelector('[aria-label="安装版本核对"]'), null, '核对区内Escape仅取消当前核对');
  assert.equal(detail.isConnected, true, '核对区Escape不冒泡关闭详情');
  assert.equal(trigger.hidden, false);
  assert.equal(state.document.activeElement === trigger, true);
  assert.deepEqual([confirmed, closed, downloaded], [0, 0, 0]);
  await click(trigger);
  assert.ok(detail.querySelector('[aria-label="安装版本核对"]'));
  const returnButton = named(detail, '返回市场目录');
  await act(async () => {
    returnButton.focus();
    returnButton.dispatchEvent(new state.browser.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  assert.equal(detail.querySelector('[aria-label="安装版本核对"]'), null, '焦点在详情其他可见入口时Escape也只取消当前核对');
  assert.equal(detail.isConnected, true);
  assert.equal(trigger.hidden, false);
  assert.equal(state.document.activeElement === trigger, true);
  assert.equal(detail.querySelector('[data-studio-cover]') === detailCover, true);
  assert.deepEqual([confirmed, closed, downloaded], [0, 0, 0]);
  assert.deepEqual(state.queries.map((query) => query.toString()), queries);
  assert.equal(state.writes(), 0); assert.equal(state.network(), 0);
});
