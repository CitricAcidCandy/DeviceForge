import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { act } from 'react';
import { JSDOM } from 'jsdom';
import type { Dispose, HostResult, JsonValue, WorkspaceInstance, WorkspaceViewContext } from '../src/plugin-sdk/index.ts';
import type { MarketplaceEntry } from '../plugins/marketplace/src/model/index.ts';
import { metadataIssues } from '../plugins/marketplace/src/model/utils/metadata.ts';
import type { PluginInstallation } from '../plugins/marketplace/src/workbench/installations.ts';
import { BROWSER_MANAGEMENT_CHANGED } from '../plugins/marketplace/src/browser-management.ts';
import { marketContext } from '../plugins/marketplace/tests/context.ts';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

function entry(index: number, version = '1.0.0'): MarketplaceEntry {
  return {
    metadata_version: 1, id: `density_${String(index).padStart(2, '0')}`, kind: 'plugin',
    name: `资源 ${String(50 - index).padStart(2, '0')}`, version,
    summary: `第 ${index + 1} 个真实目录顺序样本。`, description: '只验证本地浏览与资源管理入口。',
    keywords: [], categories: ['function'], applies_to: ['deviceforge'], supports_mcp: 'none',
    supports_agent: false, restart_policy: 'none', platforms: [], architectures: [],
    details: { release_format: 1 }, resource_id: 'a'.repeat(64),
    source: 'https://density-market.example.test', sourceName: '大量资源单元目录',
  };
}

function installation(index: number): PluginInstallation {
  const item = entry(index);
  return {
    id: item.id, name: item.name, version: '1.0.0', revision: 'b'.repeat(64),
    summary: item.summary, description: item.description, enabled: true, status: 'enabled',
    components: [{ id: `${item.id}.server`, kind: 'server', version: '1.0.0',
      revision: 'c'.repeat(64), entryPath: 'plugin.json', entryUrl: null }],
  };
}

function directory(values: readonly PluginInstallation[], bundled: readonly JsonValue[] = []): HostResult<JsonValue> {
  const empty = { known: true, pending: false, entries: [], error: null, logId: null };
  return { data: {
    snapshotVersion: 1, packages: empty,
    installations: { ...empty, entries: values.map((value) => ({
      id: value.id, name: value.name, version: value.version, revision: value.revision,
      enabled: value.enabled, status: value.status, summary: value.summary, description: value.description,
      failure: value.failure ? { phase: value.failure.phase, reason: value.failure.reason } : null,
      components: value.components.map((component) => ({ ...component })),
    })) },
    runtime: [], bundled: [...bundled], clients: [], progress: null, cleanup: [], workspaceCleanup: [],
  }, logId: 'memory-density-directory' };
}

function installationReceipt(value: PluginInstallation): HostResult<JsonValue> {
  return { data: { completed: true, result: {
    id: value.id, name: value.name, version: value.version, revision: value.revision,
    enabled: value.enabled, status: value.status, summary: value.summary, description: value.description,
    failure: value.failure ? { phase: value.failure.phase, reason: value.failure.reason } : null,
    components: value.components.map((component) => ({ ...component })),
  } }, logId: 'memory-density-enable' };
}

async function fixture(unit: TestContext, options: {
  route?: string;
  catalog?: readonly MarketplaceEntry[];
  installations?: readonly PluginInstallation[];
  metadata?: Promise<readonly MarketplaceEntry[]>;
  management?: (input: unknown) => Promise<HostResult<JsonValue>>;
  bundled?: () => readonly JsonValue[];
  serverDirectoryError?: string;
  serverPackages?: NonNullable<Parameters<typeof marketContext>[0]>['request'];
  resource?: (url: URL) => Response;
} = {}) {
  const catalog = options.catalog ?? Array.from({ length: 50 }, (_, index) => entry(index));
  for (const item of catalog) assert.deepEqual(metadataIssues(item), [], `目录样本元数据必须合法：${item.name}`);
  let installed = options.installations ?? [];
  const parser = registerCompositionStartupImports();
  assert.deepEqual(parser.diagnostics, []);
  const browser = new JSDOM('<!doctype html><html><body><main></main></body></html>', {
    url: `http://127.0.0.1:7031/#/marketplace${options.route ?? ''}`, pretendToBeVisual: true,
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
  let writes = 0, network = 0;
  unit.mock.method(globalThis, 'fetch', async () => { network++; throw new Error('大量资源单元禁止真实网络'); });
  const context = marketContext({
    request: async (input, signal) => {
      if (options.serverPackages && input.path.startsWith('/api/v2/plugin-packages/server')) return options.serverPackages(input, signal);
      if (input.method && input.method !== 'GET') { writes++; throw new Error('禁止管理写入'); }
      if (input.path === '/api/v2/plugins' && options.serverDirectoryError) {
        throw new Error(options.serverDirectoryError);
      }
      return { data: [], logId: 'memory-density-server-directory' };
    },
    call: async (input) => {
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
        (input.action !== 'snapshot' && input.action !== 'refresh')) {
        writes++;
        if (options.management) return options.management(input);
        throw new Error('禁止插件管理操作');
      }
      return directory(installed, options.bundled?.() ?? []);
    },
  });
  const { installPublicUi } = await import('../src/app/public-ui.ts');
  const removeUi = installPublicUi();
  const { createMarketplace } = await import('../plugins/marketplace/src/model/index.ts');
  const queries: URLSearchParams[] = [];
  const marketplace = createMarketplace(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (options.resource && url.pathname.startsWith('/api/v1/resources/')) return options.resource(url);
    if (init?.method && init.method !== 'GET' || !url.pathname.endsWith('/catalog')) {
      writes++; throw new Error('禁止真实下载、安装或发布');
    }
    queries.push(new URLSearchParams(url.searchParams));
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const limit = Number(url.searchParams.get('limit') ?? 24);
    const rows = limit === 100 && url.searchParams.get('kind') === 'plugin' && options.metadata ? await options.metadata : catalog;
    return Response.json({ entries: rows.slice(offset, offset + limit), total: rows.length, offset, limit });
  }, { storage: null });
  const lifetime = new AbortController();
  const snapshot: WorkspaceInstance = {
    instanceId: 'market-density.main', workspaceId: 'market-density.workspace', pluginId: 'market-density',
    provider: { pluginId: 'deviceforge_marketplace', viewId: 'deviceforge_marketplace.main' },
    target: null, visible: true, generation: 1, providerGeneration: 1, state: 'ready', reason: null,
  };
  const instance: WorkspaceViewContext = {
    signal: lifetime.signal, snapshot: () => snapshot, subscribeVisibility: () => () => undefined,
  };
  const target = w.document.querySelector('main');
  assert.ok(target);
  const { mountMarketplace } = await import('../plugins/marketplace/src/view.tsx');
  let release: Dispose | null = null;
  unit.after(async () => {
    try {
      await act(async () => { await release?.(); });
      await marketplace.dispose(); lifetime.abort();
    } finally {
      await removeUi(); parser.dispose(); browser.window.close();
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });
  await act(async () => { release = await mountMarketplace(target, context, instance, marketplace); });
  async function settle() { await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 230)); }); }
  async function flush() { await act(async () => { await new Promise<void>((resolve) => setImmediate(resolve)); }); }
  await settle();
  return {
    target, document: w.document, catalog, queries, settle, flush, currentUrl: marketplace.currentUrl,
    writes: () => writes, network: () => network,
    async updateDirectory(values: readonly PluginInstallation[]) {
      installed = values;
      await act(async () => { context.emitHostEvent(BROWSER_MANAGEMENT_CHANGED); await new Promise<void>((resolve) => setImmediate(resolve)); });
    },
  };
}

function named(root: ParentNode, label: string) {
  const result = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find((button) => (button.getAttribute('aria-label') ?? button.textContent?.trim()) === label);
  assert.ok(result, `缺少市场操作：${label}`); return result;
}
async function click(button: HTMLButtonElement) { await act(async () => { button.focus(); button.click(); }); }
async function select(root: ParentNode, label: string, value: string) {
  const labels = new Map([
    ['all', '全部状态'], ['enabled', '已启用'], ['disabled', '已停用'],
    ['integration', '集成'], ['configuration', '需要配置'], ['attention', '待处理'], ['directory', '目录顺序'], ['name', '名称排序'],
  ]);
  const optionLabel = labels.get(value); assert.ok(optionLabel, `缺少筛选选项：${value}`);
  const control = root.querySelector<HTMLButtonElement>(`[role="combobox"][aria-label="${label}"]`);
  assert.ok(control, `缺少筛选或排序：${label}`);
  await click(control);
  const option = [...control.ownerDocument.querySelectorAll<HTMLElement>('[role="option"]')]
    .find((item) => item.textContent?.trim() === optionLabel);
  assert.ok(option, `缺少筛选选项：${optionLabel}`);
  await act(async () => { option.click(); });
  assert.equal(control.textContent?.trim(), optionLabel);
}
async function type(input: HTMLInputElement, value: string) {
  const w = input.ownerDocument.defaultView; assert.ok(w);
  const setter = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value')?.set; assert.ok(setter);
  await act(async () => { setter.call(input, value); input.dispatchEvent(new w.Event('input', { bubbles: true })); });
}
function rowNames(root: ParentNode) {
  return [...root.querySelectorAll('article[data-studio-card]')].map((card) => {
    const title = card.querySelector('button[aria-label^="选择 "][aria-pressed] > span:first-child, button[aria-label^="查看 "][aria-label$=" 详情"]');
    assert.ok(title); return title.textContent?.trim();
  });
}
function range(root: ParentNode, first: number, last: number, total: number) {
  const info = root.querySelector('[aria-label="已安装分页信息"]'); assert.ok(info);
  assert.deepEqual(info.textContent?.match(/\d+/gu)?.slice(0, 3).map(Number), [first, last, total]);
}
async function enterInstalled(state: Awaited<ReturnType<typeof fixture>>) {
  const workspace = state.target.querySelector('nav[aria-label="市场工作区"]'); assert.ok(workspace);
  const button = [...workspace.querySelectorAll<HTMLButtonElement>('button')]
    .find((item) => item.textContent?.trim().startsWith('已安装'));
  assert.ok(button); await click(button); await state.flush();
}

test('已安装状态保留未知启用信息，需处理与升级只取真实状态', async () => {
  const { describeStudioState } = await import('../plugins/marketplace/src/workbench/studio/installed-catalogue.ts');
  const item: MarketplaceEntry = { ...entry(0), details: { plugin_kind: 'browser' } };
  const releaseEntry = entry(0), installed = { version: '1.0.0' };
  assert.deepEqual(describeStudioState({ entry: item, installed }), {
    enabled: undefined, label: '已安装', attention: false, update: false,
  });
  assert.deepEqual(describeStudioState({ entry: { ...item, metadataIssues: ['本地资源摘要未提供'] }, installed }), {
    enabled: undefined, label: '已安装', attention: false, update: false,
  });
  assert.deepEqual(describeStudioState({ entry: item, installed, bundledEnabled: false }), {
    enabled: false, label: '已停用', attention: false, update: false,
  });
  assert.deepEqual(describeStudioState({ entry: releaseEntry, installed, installation: installation(0) }), {
    enabled: true, label: '已启用', attention: false, update: false,
  });
  assert.equal(describeStudioState({ entry: { ...item, version: '2.0.0' }, installed }).update, true);
  assert.equal(describeStudioState({ entry: item, installed: { version: '2.0.0' } }).update, false);
  for (const status of ['recovery_blocked', 'configuration_required', 'dependencies_required'] as const) {
    assert.equal(describeStudioState({ entry: releaseEntry, installed, installation: { ...installation(0), status } }).attention, true, status);
  }
  assert.equal(describeStudioState({ entry: item, installed, cleanupWarning: true }).attention, true);
  assert.equal(describeStudioState({ entry: releaseEntry, installed,
    installation: { ...installation(0), failure: { phase: 'component_cleanup', reason: '历史清理未确认' } },
  }).attention, true);
  assert.equal(describeStudioState({ entry: item, installed, clientState: {
    id: item.id, revision: 'b'.repeat(64), phase: 'failed', message: '本次客户端失败', logId: null,
  } }).attention, true);
  for (const phase of ['missing', 'unknown', 'failed'] as const) {
    assert.equal(describeStudioState({ entry: item, installed, browserStatus: { phase, canActivate: false } }).attention, true, phase);
  }
  assert.equal(describeStudioState({ entry: item, installed, browserStatus: { phase: 'loading', canActivate: false } }).attention, false);
});

test('市场列表仅在同名或按 ID 搜索时补充标识', async unit => {
  const state = await fixture(unit, {
    catalog: [entry(0), { ...entry(1), name: entry(0).name }, entry(2)],
    installations: [installation(2)],
  });
  const rows = () => Array.from(state.target.querySelectorAll('article[data-studio-card]'), row => row.textContent ?? '');
  assert.match(rows()[0] ?? '', /density_00/u);
  assert.match(rows()[1] ?? '', /density_01/u);
  assert.doesNotMatch(rows()[2] ?? '', /density_02/u);
  await enterInstalled(state);
  assert.doesNotMatch(rows()[0] ?? '', /density_02/u);
  const input = state.target.querySelector<HTMLInputElement>('input[aria-label="搜索市场"]'); assert.ok(input);
  await type(input, 'DENSITY_02');
  assert.match(rows()[0] ?? '', /density_02/u);
  assert.equal(state.writes(), 0);
});

test('发现页预览跟随选中项，同版合并展示，有更新时保留依赖处理入口', async (unit) => {
  const state = await fixture(unit, {
    catalog: [entry(0), entry(1, '1.3.2'), entry(2), entry(3, '0.9.0')],
    installations: [installation(0), { ...installation(1), status: 'dependencies_required' }, installation(3)],
  });
  const preview = () => {
    const pane = state.target.querySelector('aside[aria-label="当前资源"]');
    assert.ok(pane);
    return pane;
  };
  assert.deepEqual(rowNames(state.target), ['资源 49', '资源 48'], '保留更新和新插件，隐藏同版及低版本');
  const firstRow = state.target.querySelector('[data-studio-card]');
  const version = firstRow?.querySelector('[data-marketplace-card-version]');
  assert.equal(version?.textContent, 'v1.0.0', '更新前版本签保留本地版本');
  assert.equal(version?.parentElement?.previousElementSibling, firstRow?.querySelector('[data-resource-title]'));
  assert.match(version?.parentElement?.textContent ?? '', /→ 1.3.2/u);
  assert.match(preview().textContent ?? '', /可更新1.3.2/u);
  await click(named(state.target, '显示已安装'));
  assert.deepEqual(rowNames(state.target), ['资源 50', '资源 49', '资源 48', '资源 47']);
  await click(named(state.target, '选择 资源 50'));
  assert.equal(preview().querySelector('h2')?.textContent, '资源 50');
  assert.equal(preview().textContent?.match(/1.0.0/gu)?.length, 1);
  assert.match(preview().textContent ?? '', /版本一致/u);
  await click(named(state.target, '选择 资源 49'));
  assert.match(preview().textContent ?? '', /缺少必要依赖.*已安装1.0.0.*市场版本可更新1.3.2/u);
  assert.equal(named(preview(), '查看依赖').disabled, false);
  assert.ok(named(preview(), '展开 资源 49 详情'));
  await click(named(state.target, '选择 资源 48'));
  assert.doesNotMatch(preview().textContent ?? '', /版本一致|可更新|缺少必要依赖/u);
  assert.ok(named(preview(), '安装 1.0.0'));
  await click(named(state.target, '选择 资源 47'));
  assert.match(preview().textContent ?? '', /已安装1.0.0.*市场版本0.9.0/u);
  assert.doesNotMatch(preview().textContent ?? '', /版本一致|可更新/u);
  assert.equal(state.writes(), 0);
});

test('发现页先隐藏无更新的安装项再分页，跨页补齐并保留目录顺序', async unit => {
  const catalog = Array.from({ length: 105 }, (_, index) => entry(index));
  const state = await fixture(unit, { catalog, installations: Array.from({ length: 80 }, (_, index) => installation(index)) });
  assert.deepEqual(rowNames(state.target), catalog.slice(80, 104).map(item => item.name));
  assert.equal(state.target.querySelector('[aria-label="市场分页信息"]')?.textContent, '1–24 / 25');
  const reads = state.queries.length;
  await click(named(state.target, '市场下一页'));
  assert.deepEqual(rowNames(state.target), [catalog[104]?.name]);
  await click(named(state.target, '显示已安装'));
  assert.deepEqual(rowNames(state.target), catalog.slice(0, 24).map(item => item.name));
  assert.equal(state.queries.length, reads);
  assert.equal(state.writes(), 0);
});

test('发现页全部已安装时可主动显示，停用项也默认隐藏', async unit => {
  const state = await fixture(unit, { catalog: [entry(0)], installations: [{ ...installation(0), enabled: false }] });
  assert.match(state.target.textContent ?? '', /插件均已安装，暂无更新/u);
  await click(named(state.target, '查看全部匹配项'));
  assert.deepEqual(rowNames(state.target), [entry(0).name]);
  await click(named(state.target, '显示已安装'));
  assert.equal(state.target.querySelector('[data-marketplace-catalogue]'), null);
  assert.equal(state.writes(), 0);
});

test('远端五十条资源保持每页二十四条及服务端顺序，不在前端跨页排序', async (unit) => {
  const state = await fixture(unit);
  const catalogue = state.target.querySelector('[data-marketplace-catalogue]'); assert.ok(catalogue);
  assert.equal(catalogue.getAttribute('data-catalogue-layout'), 'discover', '发现页使用功能媒体目录');
  assert.deepEqual(rowNames(state.target), state.catalog.slice(0, 24).map((item) => item.name));
  assert.equal(state.target.querySelector('[data-studio-scene]'), null);
  assert.equal(named(state.target, '市场上一页').disabled, true);
  await click(named(state.target, '市场下一页')); await state.settle();
  assert.deepEqual(rowNames(state.target), state.catalog.slice(24, 48).map((item) => item.name));
  await click(named(state.target, '市场下一页')); await state.settle();
  assert.deepEqual(rowNames(state.target), state.catalog.slice(48).map((item) => item.name));
  assert.equal(named(state.target, '市场下一页').disabled, true);
  assert.deepEqual(state.queries.map((query) => Number(query.get('offset') ?? 0)), [0, 24, 48]);
  assert.deepEqual(state.queries.map((query) => Number(query.get('limit'))), [24, 24, 24]);
  assert.equal(state.target.querySelector('[role="combobox"][aria-label="已安装排序"]'), null);
  assert.equal(state.writes(), 0); assert.equal(state.network(), 0);
});

test('已安装五十条在本地按十二条分页，搜索和排序回第一页且不重查远端目录', async (unit) => {
  const values = Array.from({ length: 50 }, (_, index) => installation(index));
  const state = await fixture(unit, { installations: values });
  await enterInstalled(state);
  const catalogue = state.target.querySelector('[data-marketplace-catalogue]'); assert.ok(catalogue);
  assert.equal(catalogue.getAttribute('data-catalogue-layout'), 'installed', '已安装使用独立管理目录');
  assert.ok(state.queries.some((query) => query.get('kind') === 'plugin' && query.get('limit') === '100'), '允许独立读取已安装元数据');
  const reads = state.queries.map((query) => query.toString());
  assert.deepEqual(rowNames(state.target), values.slice(0, 12).map((item) => item.name));
  range(state.target, 1, 12, 50);
  assert.equal(named(state.target, '已安装上一页').disabled, true);
  await click(named(state.target, '已安装下一页'));
  assert.deepEqual(rowNames(state.target), values.slice(12, 24).map((item) => item.name));
  range(state.target, 13, 24, 50);
  await select(state.target, '已安装状态', 'enabled');
  assert.deepEqual(rowNames(state.target), values.slice(0, 12).map((item) => item.name));
  range(state.target, 1, 12, 50);
  await click(named(state.target, '已安装下一页'));
  await select(state.target, '已安装排序', 'name');
  assert.deepEqual(rowNames(state.target), values.slice().reverse().slice(0, 12).map((item) => item.name));
  range(state.target, 1, 12, 50);
  await select(state.target, '已安装排序', 'directory');
  assert.deepEqual(rowNames(state.target), values.slice(0, 12).map((item) => item.name));
  for (let page = 1; page < 5; page++) await click(named(state.target, '已安装下一页'));
  assert.deepEqual(rowNames(state.target), values.slice(48).map((item) => item.name));
  range(state.target, 49, 50, 50);
  assert.equal(named(state.target, '已安装下一页').disabled, true);
  await click(named(state.target, '已安装上一页'));
  assert.deepEqual(rowNames(state.target), values.slice(36, 48).map((item) => item.name));
  range(state.target, 37, 48, 50);
  const input = state.target.querySelector<HTMLInputElement>('input[aria-label="搜索市场"]'); assert.ok(input);
  await type(input, '资源 48');
  assert.deepEqual(rowNames(state.target), ['资源 48']);
  range(state.target, 1, 1, 1);
  assert.equal(input.value, '资源 48');
  await type(input, '没有这样的资源');
  assert.deepEqual(rowNames(state.target), []);
  assert.match(state.target.textContent ?? '', /没有找到匹配的已安装插件/u);
  range(state.target, 0, 0, 0);
  await type(input, '');
  assert.deepEqual(rowNames(state.target), values.slice(0, 12).map((item) => item.name));
  range(state.target, 1, 12, 50);
  await state.settle();
  assert.deepEqual(state.queries.map((query) => query.toString()), reads, '本地搜索、排序和翻页不新增远端目录请求');
  assert.equal(state.writes(), 0); assert.equal(state.network(), 0);
});

test('已安装列表直接显示启停状态，切换仅触发对应插件的管理请求', async (unit) => {
  const values: readonly PluginInstallation[] = [installation(0), { ...installation(1), enabled: false, status: 'installed' }];
  const state = await fixture(unit, { catalog: [entry(0), entry(1)], installations: values });
  await enterInstalled(state);
  const enabled = named(state.target, '启用 资源 50');
  assert.equal(enabled.getAttribute('aria-checked'), 'true');
  assert.equal(named(state.target, '启用 资源 49').getAttribute('aria-checked'), 'false');
  assert.equal(state.writes(), 0);
  await click(enabled);
  assert.equal(state.writes(), 1);
  assert.equal(state.target.querySelector('[data-studio-inspector]'), null);
});

test('已安装状态筛选显示真实启停、升级与需处理资源，筛选过程不执行管理动作', async (unit) => {
  const values: readonly PluginInstallation[] = [
    installation(0),
    { ...installation(1), enabled: false, status: 'installed' },
    { ...installation(2), status: 'configuration_required' },
    { ...installation(3), status: 'dependencies_required' },
    { ...installation(4), failure: { phase: 'component_cleanup', reason: '历史回收未确认' } },
    installation(5),
  ];
  const catalog = Array.from({ length: 6 }, (_, index) => entry(index, index === 0 ? '2.0.0' : '1.0.0'));
  const state = await fixture(unit, { catalog, installations: values });
  await enterInstalled(state);
  const reads = state.queries.map((query) => query.toString());
  const expected = new Map([
    ['all', ['资源 50', '资源 49', '资源 48', '资源 47', '资源 46', '资源 45']],
    ['enabled', ['资源 50', '资源 48', '资源 47', '资源 46', '资源 45']],
    ['disabled', ['资源 49']],
  ]);
  for (const [filter, names] of expected) {
    await select(state.target, '已安装状态', filter);
    assert.deepEqual(rowNames(state.target), names, filter);
    range(state.target, 1, names.length, names.length);
  }
  await select(state.target, '已安装状态', 'all');
  await click(named(state.target, '可更新 1'));
  assert.deepEqual(rowNames(state.target), ['资源 50']);
  await click(named(state.target, '可更新 1'));
  await select(state.target, '已安装状态', 'attention');
  assert.deepEqual(rowNames(state.target), ['资源 48', '资源 47', '资源 46']);
  assert.match(state.target.textContent ?? '', /需要配置/u);
  assert.match(state.target.textContent ?? '', /缺少必要依赖/u);
  assert.match(state.target.textContent ?? '', /历史回收未确认/u);
  await state.settle();
  assert.deepEqual(state.queries.map((query) => query.toString()), reads);
  assert.equal(state.writes(), 0); assert.equal(state.network(), 0);
});

test('已安装可叠加分类、状态和多词搜索，更新与必要依赖独立计数', async (unit) => {
  const state = await fixture(unit, { catalog: [
    { ...entry(0, '2.0.0'), categories: ['integration'], keywords: ['Android'] }, entry(1, '2.0.0'), entry(2),
  ], installations: [
    { ...installation(0), enabled: false, status: 'dependencies_required' }, installation(1),
    { ...installation(2), enabled: false, status: 'configuration_required' },
  ] });
  await enterInstalled(state);
  const reads = state.queries.length;
  await click(named(state.target, '可更新 2'));
  assert.deepEqual(rowNames(state.target), ['资源 50', '资源 49']);
  await click(named(state.target, '缺少必要依赖 1'));
  assert.deepEqual(rowNames(state.target), ['资源 50']);
  const row = named(state.target, '查看依赖 · 资源 50').closest('article');
  assert.match(row?.textContent ?? '', /缺少必要依赖.*可更新/u);
  await select(state.target, '已安装分类', 'integration');
  await select(state.target, '已安装状态', 'disabled');
  const input = state.target.querySelector<HTMLInputElement>('input[aria-label="搜索市场"]'); assert.ok(input);
  await type(input, 'android   1.0.0 集成');
  assert.deepEqual(rowNames(state.target), ['资源 50']);
  await select(state.target, '已安装状态', 'configuration');
  assert.deepEqual(rowNames(state.target), []);
  await click(named(state.target, '清空筛选'));
  assert.equal(input.value, '');
  assert.deepEqual(rowNames(state.target), ['资源 50', '资源 49', '资源 48']);
  assert.equal(state.queries.length, reads);
  assert.equal(state.network(), 0); assert.equal(state.writes(), 0);
});

test('市场内容导航始终保留，发现页可直接叠加插件状态并携带搜索词切换类型', async (unit) => {
  const state = await fixture(unit, { catalog: [entry(0, '2.0.0'), entry(1)], installations: [
    { ...installation(0), enabled: false, status: 'dependencies_required' }, installation(1),
  ] });
  const input = state.target.querySelector<HTMLInputElement>('input[aria-label="搜索市场"]'); assert.ok(input);
  const nav = state.target.querySelector('[aria-label="市场导航"]'); assert.ok(nav);
  await type(input, 'density_00');
  await click(named(state.target, '缺少必要依赖 1'));
  assert.equal(named(nav, '插件').getAttribute('aria-pressed'), 'true');
  await click(named(state.target, '可更新 1'));
  assert.deepEqual(rowNames(state.target), ['资源 50']);
  assert.equal(named(state.target, '缺少必要依赖 1').getAttribute('aria-pressed'), 'true');
  await click(named(nav, '工具')); await state.settle();
  assert.equal(state.queries.at(-1)?.get('kind'), 'tool');
  assert.equal(state.queries.at(-1)?.get('q'), 'density_00');
  assert.equal(input.value, 'density_00');
  assert.equal(state.target.querySelector('[aria-label="筛选已安装插件"]'), null);
  assert.equal(state.writes(), 0);
});

test('一键更新覆盖筛选结果的全部分页，跳过恢复受阻、同版及未安装项', async unit => {
  const installed = Array.from({ length: 16 }, (_, i) => installation(i));
  installed[13] = { ...installation(13), status: 'recovery_blocked' };
  installed[14] = { ...installation(14), enabled: false, status: 'installed' };
  const catalog = Array.from({ length: 17 }, (_, i) => entry(i, i === 15 ? '1.0.0' : '2.0.0'));
  const calls: unknown[] = [];
  const state = await fixture(unit, { catalog, installations: installed, management: async input => {
    const i = calls.length; calls.push(input);
    const next = { ...installation(i), version: '2.0.0', revision: 'd'.repeat(64) };
    installed[i] = next;
    return installationReceipt(next);
  } });
  await enterInstalled(state);
  await select(state.target, '已安装状态', 'enabled');
  await click(named(state.target, '一键更新 13')); await state.flush();
  assert.equal(calls.length, 13);
  for (const [i, input] of calls.entries()) {
    const current = installation(i);
    assert.deepEqual(input, { action: 'installation', operation: 'update', id: current.id, revision: current.revision,
      source: { kind: 'market', releaseId: current.id, version: '2.0.0', releaseDigest: 'a'.repeat(64),
        sourceUrl: `${state.currentUrl()}/api/v1/resources/${'a'.repeat(64)}` } });
  }
  assert.match(state.target.textContent ?? '', /已更新 13 个插件/u);
  assert.equal(state.network(), 0);
});

test('发现页一键更新串行执行，失败继续，目录变化不回退安装，未读到目标版本不报成功', async unit => {
  const installed = [0, 1, 2, 3].map(installation);
  const calls: string[] = [];
  let finish!: (value: HostResult<JsonValue>) => void;
  const first = new Promise<HostResult<JsonValue>>(resolve => { finish = resolve; });
  const state = await fixture(unit, { catalog: installed.map((_, i) => entry(i, '2.0.0')), installations: installed,
    management: async input => {
      const { id } = input as { id: string }; calls.push(id);
      if (calls.length === 1) return first;
      if (id === installation(1).id) throw new Error('更新失败');
      return installationReceipt({ ...installation(3), version: '2.0.0' });
    } });
  await click(named(state.target, '一键更新 4'));
  assert.match(state.target.textContent ?? '', /正在更新 1\/4 · 资源 50/u);
  assert.equal(named(state.target, '一键更新 4').disabled, true);
  assert.deepEqual(calls, [installation(0).id]);
  const next = { ...installation(0), version: '2.0.0' };
  installed[0] = next; installed.splice(2, 1);
  await act(async () => { finish(installationReceipt(next)); }); await state.flush();
  assert.deepEqual(calls, [0, 1, 3].map(i => installation(i).id));
  assert.match(state.target.textContent ?? '', /已更新 1 个插件，3 个未完成.*资源 49：更新失败.*资源 48：安装状态已变化.*资源 47：未读到目标版本/u);
  assert.equal(state.network(), 0);
});

test('一键更新旧版单包沿用摘要校验和指定版本的 PUT，不提交新安装', async unit => {
  const digest = createHash('sha256').update('mock-zip').digest('hex');
  const item = { ...entry(0, '2.0.0'), resource_id: digest, details: { plugin_kind: 'server' } };
  let pkg = { id: item.id, version: '1.0.0', kind: 'server', entry_path: 'server.json', runtime: 'native', installed_at: 1 };
  const calls: string[] = [];
  const state = await fixture(unit, { catalog: [item], resource: url => {
    calls.push(url.pathname);
    return new Response('mock-zip', { headers: { 'x-resource-filename': 'sample.zip' } });
  }, serverPackages: async input => {
    if (input.method === 'GET') return { data: [pkg], logId: null };
    calls.push(`${input.method} ${input.path}`);
    pkg = { ...pkg, version: '2.0.0' };
    return { data: pkg, logId: null };
  } });
  await click(named(state.target, '一键更新 1')); await state.flush();
  assert.deepEqual(calls, [`/api/v1/resources/${digest}`, `PUT /api/v2/plugin-packages/server/${item.id}?format=zip&expected_version=2.0.0`]);
  assert.match(state.target.textContent ?? '', /已更新 1 个插件/u);
  assert.equal(state.writes(), 0); assert.equal(state.network(), 0);
});

test('一键更新回读安装目录失败时停止余下队列，不把已提交当作更新成功', async unit => {
  let sent = false;
  const state = await fixture(unit, { catalog: [entry(0, '2.0.0'), entry(1, '2.0.0')],
    installations: [installation(0), installation(1)], management: async () => {
      sent = true; return installationReceipt({ ...installation(0), version: '2.0.0' });
    }, serverPackages: async () => {
      if (sent) throw new Error('测试目录离线');
      return { data: [], logId: null };
    } });
  await click(named(state.target, '一键更新 2')); await state.flush();
  assert.equal(state.writes(), 1);
  assert.match(state.target.textContent ?? '', /已更新 0 个插件，1 个未完成，1 个未开始.*无法回读安装目录.*资源 50：更新结果待确认/u);
});

test('一键更新未收到最终回执时不重试，也不派发下一项', async unit => {
  const state = await fixture(unit, { catalog: [entry(0, '2.0.0'), entry(1, '2.0.0')],
    installations: [installation(0), installation(1)], management: async () => ({ data: { completed: false }, logId: 'pending-log' }) });
  await click(named(state.target, '一键更新 2')); await state.flush();
  assert.equal(state.writes(), 1);
  assert.match(state.target.textContent ?? '', /1 个未开始.*后台操作结果未确认.*资源 50：.*pending-log/u);
});

test('停止后续更新后，晚到回执不再触发下一项', async unit => {
  let finish!: (value: HostResult<JsonValue>) => void;
  const write = new Promise<HostResult<JsonValue>>(resolve => { finish = resolve; });
  const state = await fixture(unit, { catalog: [entry(0, '2.0.0'), entry(1, '2.0.0')],
    installations: [installation(0), installation(1)], management: async () => write });
  await click(named(state.target, '一键更新 2'));
  await click(named(state.target, '停止后续更新'));
  await act(async () => { finish(installationReceipt({ ...installation(0), version: '2.0.0' })); }); await state.flush();
  assert.equal(state.writes(), 1);
  assert.match(state.target.textContent ?? '', /已停止等待，后台可能仍在运行/u);
  assert.doesNotMatch(state.target.textContent ?? '', /已更新 \d+ 个插件/u);
});

test('在市场版本返回前筛选可更新，补齐资料后自动显示匹配项', async (unit) => {
  let resolve!: (entries: readonly MarketplaceEntry[]) => void;
  const promise = new Promise<readonly MarketplaceEntry[]>(done => { resolve = done; });
  const state = await fixture(unit, { catalog: [], installations: [installation(0)], metadata: promise });
  await enterInstalled(state);
  await click(named(state.target, '可更新 …'));
  assert.deepEqual(rowNames(state.target), []);
  await act(async () => { resolve([entry(0, '2.0.0')]); });
  await state.flush();
  assert.equal(named(state.target, '可更新 1').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(rowNames(state.target), ['资源 50']);
  assert.equal(state.writes(), 0);
});

test('取消发布后焦点回到打开浮层的按钮，目录保持只读', async (unit) => {
  const state = await fixture(unit, { catalog: [entry(0)], installations: [] });
  const trigger = named(state.target, '上传发布');
  await click(trigger);
  await click(named(state.document, '取消'));
  await state.settle();
  assert.ok(state.document.activeElement === trigger);
  assert.equal(state.writes(), 0);
});

test('待处理筛选保留依赖配置操作入口且不写入', async (unit) => {
  const state = await fixture(unit, { catalog: [entry(0), entry(1), entry(2)], installations: [
    installation(0), { ...installation(1), status: 'dependencies_required' },
    { ...installation(2), enabled: false, status: 'configuration_required' },
  ] });
  await enterInstalled(state);
  await select(state.target, '已安装状态', 'attention');
  assert.deepEqual(rowNames(state.target), ['资源 49', '资源 48']);
  assert.match(named(state.target, '查看依赖 · 资源 49').closest('article')?.textContent ?? '', /缺少必要依赖.*查看依赖/u);
  await click(named(state.target, '查看依赖 · 资源 49'));
  const dependencies = state.target.querySelector('[aria-label="资源 49 依赖"]');
  assert.ok(dependencies);
  await click(named(dependencies, '关闭'));
  assert.match(named(state.target, '去配置 · 资源 48').closest('article')?.textContent ?? '', /需要配置.*去配置/u);
  await click(named(state.target, '去配置 · 资源 48'));
  assert.match(state.document.querySelector('[role="dialog"]')?.textContent ?? '', /配置 · 资源 48/u);
  await click(named(state.document, '关闭任务'));
  await select(state.target, '已安装状态', 'all');
  assert.deepEqual(rowNames(state.target), ['资源 50', '资源 49', '资源 48']);
  assert.equal(state.writes(), 0);
  assert.equal(state.network(), 0);
});

test('设备页跳转市场按发布和组件定位操作，失效的目标不会在后续刷新中误打开', async (unit) => {
  const state = await fixture(unit, { route: '?dependencies=density_00', catalog: [entry(0)], installations: [installation(0)] });
  const browser = state.document.defaultView;
  assert.ok(browser);
  const follow = async (query: string) => {
    await act(async () => {
      browser.history.replaceState(null, '', `#/marketplace?${query}`);
      browser.dispatchEvent(new browser.HashChangeEvent('hashchange'));
    });
    assert.equal(browser.location.hash, '#/marketplace');
  };
  const dependencyPanel = () => state.target.querySelector('[aria-label="资源 50 依赖"]');
  assert.ok(dependencyPanel());
  assert.equal(browser.location.hash, '#/marketplace');
  await click(named(dependencyPanel()!, '关闭'));
  await follow('dependencies=density_00.server');
  assert.ok(dependencyPanel());
  await click(named(dependencyPanel()!, '关闭'));
  await follow('configure=density_00');
  assert.match(state.document.querySelector('[role="dialog"]')?.textContent ?? '', /配置 · 资源 50/u);
  await click(named(state.document, '关闭任务'));
  await follow('dependencies=density_01');
  assert.match(state.target.textContent ?? '', /未找到 density_01/u);
  await state.updateDirectory([installation(0), installation(1)]);
  assert.equal(state.target.querySelector('[aria-label="资源 49 依赖"]'), null);
  await follow('manage=density_00');
  assert.ok(state.target.querySelector('[aria-label="资源 50 详情"]'));
  assert.equal(state.writes(), 0);
  assert.equal(state.network(), 0);
});

test('实时目录变化保留当前页和主内容详情，显式刷新再重算筛选并移除真正卸载项', async (unit) => {
  const values = Array.from({ length: 50 }, (_, index) => installation(index));
  const state = await fixture(unit, { installations: values });
  await enterInstalled(state);
  await select(state.target, '已安装状态', 'enabled');
  await click(named(state.target, '已安装下一页'));
  const visibleNames = rowNames(state.target);
  const selected = named(state.target, '查看 资源 38 详情');
  const selectedCard = selected.closest<HTMLElement>('article[data-studio-card]'); assert.ok(selectedCard);
  await click(selected);
  const detail = state.target.querySelector<HTMLElement>('section[role="region"][aria-label="资源 38 详情"]'); assert.ok(detail);
  assert.equal(detail.closest('article'), null);
  assert.ok(selectedCard.closest('[hidden],[inert]'));
  const reads = state.queries.map((query) => query.toString());
  const revised = values.map((item) => item.id === 'density_12'
    ? { ...item, enabled: false, status: 'installed' as const, revision: 'd'.repeat(64) } : item);
  const incoming = [...revised.filter((item) => item.id !== 'density_30').reverse(), installation(50)];
  await state.updateDirectory(incoming);
  assert.deepEqual(rowNames(state.target), visibleNames, '实时状态和目录顺序变化不能移动当前页已有行');
  range(state.target, 13, 24, 50);
  assert.equal(selectedCard, selected.closest('article[data-studio-card]'));
  assert.equal(selected.isConnected, true);
  assert.equal(state.target.querySelector('section[role="region"]'), detail);
  assert.equal(named(selectedCard, '启用 资源 38').getAttribute('aria-checked'), 'false', '不再满足已启用筛选的当前卡片仍保留，并展示真实新状态');
  assert.equal(named(detail, '启用 资源 38').getAttribute('aria-checked'), 'false');
  assert.deepEqual(state.queries.map((query) => query.toString()), reads, '目录事件仅更新本地成员，不重查市场');
  await click(named(detail, '返回市场目录'));
  assert.equal(state.document.activeElement, selected);
  await click(named(state.target, '已安装下一页'));
  assert.deepEqual(rowNames(state.target), revised.filter((item) => item.id !== 'density_30').slice(24, 36).map((item) => item.name));
  range(state.target, 25, 36, 50);
  await click(named(state.target, '已安装下一页'));
  await click(named(state.target, '已安装下一页'));
  assert.deepEqual(rowNames(state.target), ['资源 01', '资源 00'], '新匹配项只追加，已卸载项从已选成员中移除');
  range(state.target, 49, 50, 50);
  await click(named(state.target, '刷新资源市场')); await state.flush();
  assert.deepEqual(rowNames(state.target), incoming.filter((item) => item.enabled).slice(0, 12).map((item) => item.name));
  range(state.target, 1, 12, 49);
  const input = state.target.querySelector<HTMLInputElement>('input[aria-label="搜索市场"]'); assert.ok(input);
  await type(input, '资源 38');
  assert.equal(input.value, '资源 38');
  assert.deepEqual(rowNames(state.target), []);
  range(state.target, 0, 0, 0);
  await state.settle();
  const additional = state.queries.slice(reads.length);
  assert.ok(additional.length > 0, '显式刷新允许独立刷新已安装元数据');
  assert.ok(additional.every((query) => query.get('kind') === 'plugin' && query.get('limit') === '100' && !query.has('q')));
  assert.equal(state.document.querySelector('[role="dialog"]'), null);
  assert.equal(state.writes(), 0); assert.equal(state.network(), 0);
});

test('已安装本地详情在元数据延迟到达后更新真实资料，保留原卡片及返回入口', async (unit) => {
  let deliver: (values: readonly MarketplaceEntry[]) => void = () => { throw new Error('元数据响应尚未建立'); };
  const metadata = new Promise<readonly MarketplaceEntry[]>((resolve) => { deliver = resolve; });
  unit.after(() => { deliver([]); });
  const local = { ...installation(30), summary: '', description: '' };
  const remote: MarketplaceEntry = { ...entry(30, '2.0.0'), description: '延迟到达的市场描述，支持新的资源配置。' };
  assert.deepEqual(metadataIssues(remote), []);
  const state = await fixture(unit, { catalog: [], installations: [local], metadata });
  await enterInstalled(state);
  assert.ok(state.queries.some((query) => query.get('kind') === 'plugin' && query.get('limit') === '100'));
  const title = named(state.target, `打开 ${local.name} 详情`);
  const selectedCard = title.closest<HTMLElement>('article[data-studio-card]'); assert.ok(selectedCard);
  await click(title);
  const initial = state.target.querySelector<HTMLElement>(`section[role="region"][aria-label="${local.name} 详情"]`); assert.ok(initial);
  assert.doesNotMatch(initial.textContent ?? '', /作者暂未提供详细说明/u, '缺少作者正文时不追加市场占位说明');
  assert.equal(initial.closest('article'), null);
  await act(async () => { deliver([remote]); await new Promise<void>((resolve) => setImmediate(resolve)); });
  assert.equal(named(state.target, `打开 ${local.name} 详情`), title, '补齐市场资料不能替换已安装条目的真实标题入口');
  assert.equal(title.closest('article[data-studio-card]'), selectedCard);
  const current = state.target.querySelector<HTMLElement>('section[role="region"]'); assert.ok(current);
  assert.equal(current.closest('article'), null, '补齐资料后仍为独立主内容详情');
  assert.equal(current.getAttribute('aria-label'), `${remote.name} 详情`);
  assert.equal(state.target.querySelectorAll('section[role="region"]').length, 1);
  const overview = current.querySelector('[data-marketplace-overview]'); assert.ok(overview);
  const technicalDetails = current.querySelector('[data-marketplace-technical]'); assert.ok(technicalDetails);
  assert.match(overview.textContent ?? '', /延迟到达的市场描述，支持新的资源配置/u);
  assert.equal(current.querySelector('[role="tab"],[role="tabpanel"]'), null, '资料晚到后仍与作者正文同屏');
  const terms = [...technicalDetails.querySelectorAll('dt')];
  function technical(label: string) {
    const term = terms.find((item) => item.textContent === label);
    assert.ok(term, `缺少当前技术资料：${label}`); return term.nextElementSibling?.textContent;
  }
  assert.equal(technical('标识'), remote.id);
  assert.equal(technical('版本'), remote.version);
  assert.equal(technical('来源'), state.currentUrl());
  assert.equal(current.querySelector('[data-studio-scene]'), null);
  await click(named(current, '返回市场目录'));
  assert.equal(state.document.activeElement, title);
  assert.equal(state.document.querySelector('[role="dialog"]'), null);
  assert.equal(state.writes(), 0); assert.equal(state.network(), 0);
});

for (const fromOverview of [false, true]) {
test(fromOverview ? '从概览进入更新核对后冻结完整目标，晚到更高市场版本不替换已选资源'
  : '打开更新时冻结目标版本，晚到更高市场版本不替换本次核对的安装目标', async (unit) => {
  let deliver: (values: readonly MarketplaceEntry[]) => void = () => { throw new Error('元数据响应尚未建立'); };
  const metadata = new Promise<readonly MarketplaceEntry[]>((resolve) => { deliver = resolve; });
  unit.after(() => { deliver([]); });
  const local = installation(0);
  const selectedRelease: MarketplaceEntry = { ...entry(0, '2.0.0'), resource_id: 'c'.repeat(64),
    restart_policy: fromOverview ? 'plugin_reload' : 'none' };
  const laterRelease = { ...entry(0, '3.0.0'), resource_id: 'd'.repeat(64) };
  const state = await fixture(unit, { catalog: [selectedRelease], installations: [local], metadata });
  await enterInstalled(state);
  const selected = named(state.target, `查看 ${local.name} 详情`).closest<HTMLElement>('article[data-studio-card]'); assert.ok(selected);
  const title = named(selected, `查看 ${local.name} 详情`);
  const update = named(selected, `更新 ${local.name} 至 v2.0.0`);
  const origin = fromOverview ? title : update;
  await click(origin);
  let detail = state.target.querySelector<HTMLElement>(`section[role="region"][aria-label="${local.name} 详情"]`); assert.ok(detail);
  if (fromOverview) {
    await click(named(detail, '更新至 v2.0.0'));
    detail = state.target.querySelector<HTMLElement>(`section[role="region"][aria-label="${local.name} 详情"]`); assert.ok(detail);
    const comparison = detail.querySelector('[aria-label="安装版本核对"]'); assert.ok(comparison);
    const current = comparison.querySelector('[data-version-snapshot]'); assert.ok(current);
    const target = comparison.querySelector('[data-version-target]'); assert.ok(target);
    assert.match(current.textContent ?? '', /v1\.0\.0/u);
    assert.match(target.textContent ?? '', /v2\.0\.0/u);
    assert.equal(current.querySelector('[data-version-source],[data-version-restart]'), null,
      '旧安装快照没有真实来源或生效声明，不能借用新版本资料填比较侧');
    assert.equal(target.querySelector('[data-version-source]')?.textContent, state.currentUrl());
    assert.equal(target.querySelector('[data-version-restart]')?.textContent, '重载插件');
    assert.equal(comparison.querySelectorAll('[data-version-source]').length, 1);
    assert.equal(comparison.querySelectorAll('[data-version-restart]').length, 1);
    assert.equal([...comparison.querySelectorAll('button')].filter((button) => button.textContent?.trim() === '确认更新').length, 1);
    assert.equal(state.writes(), 0, '查看两侧版本及目标资料不提交安装');
    await click(named(comparison, '取消'));
    assert.equal(detail.querySelector('[aria-label="安装版本核对"]'), null);
    assert.equal(detail.isConnected, true);
    assert.equal(state.writes(), 0, '取消核对只回到同资源概览');
    await click(named(detail, '更新至 v2.0.0'));
    detail = state.target.querySelector<HTMLElement>(`section[role="region"][aria-label="${local.name} 详情"]`); assert.ok(detail);
  }
  function comparedVersion(surface: ParentNode) {
    const comparison = surface.querySelector('[aria-label="安装版本核对"]'); assert.ok(comparison);
    return comparison.textContent ?? '';
  }
  assert.match(comparedVersion(detail), /v2\.0\.0/u);
  const currentVersion = detail.querySelector('[aria-label="安装版本核对"] [data-version-snapshot]'); assert.ok(currentVersion);
  assert.match(currentVersion.textContent ?? '', /当前安装/u);
  assert.match(currentVersion.textContent ?? '', /v1\.0\.0/u);
  assert.equal(named(detail, '确认更新').disabled, false);
  assert.equal(state.writes(), 0);
  const reads = state.queries.map((query) => query.toString());
  await act(async () => { deliver([laterRelease]); await new Promise<void>((resolve) => setImmediate(resolve)); });
  assert.ok(named(selected, `更新 ${local.name} 至 v3.0.0`), '目录可以更新为晚到的最新发行资料');
  detail = state.target.querySelector<HTMLElement>(`section[role="region"][aria-label="${local.name} 详情"]`); assert.ok(detail);
  assert.match(comparedVersion(detail), /v2\.0\.0/u);
  assert.doesNotMatch(comparedVersion(detail), /v3\.0\.0/u);
  const technicalDetails = detail.querySelector('[data-marketplace-technical]'); assert.ok(technicalDetails);
  const technical = new Map([...technicalDetails.querySelectorAll('dt')].map((term) => [term.textContent, term.nextElementSibling?.textContent]));
  assert.equal(technical.get('版本'), selectedRelease.version);
  assert.equal(technical.get('资源摘要'), selectedRelease.resource_id, '目标摘要必须跟本次选中的v2一起冻结');
  assert.equal(state.writes(), 0, '打开、补齐资料和同屏查阅都不提交安装');
  assert.deepEqual(state.queries.map((query) => query.toString()), reads);
  await click(named(detail, '返回市场目录'));
  assert.equal(state.document.activeElement, origin, fromOverview
    ? '从名称进入概览再发起更新，返回仍聚焦最初名称，不能改挂到卡片更新按钮'
    : '返回本次真实更新入口，后台资料更新不能替换原入口');
  await click(named(selected, `更新 ${local.name} 至 v3.0.0`));
  const next = state.target.querySelector<HTMLElement>(`section[role="region"][aria-label="${local.name} 详情"]`); assert.ok(next);
  assert.match(comparedVersion(next), /v3\.0\.0/u, '返回后重新选择才核对新的目标版本');
  assert.equal(state.writes(), 0); assert.equal(state.network(), 0);
});
}

test('真实启停请求等待时保留原开关位置，失败后须只读检查才恢复已知状态', async (unit) => {
  const local = installation(0);
  const calls: unknown[] = [];
  let rejectWrite: (reason: Error) => void = () => { throw new Error('启停响应尚未建立'); };
  let finishWrite: (value: HostResult<JsonValue>) => void = () => undefined;
  const write = new Promise<HostResult<JsonValue>>((resolve, reject) => { finishWrite = resolve; rejectWrite = reject; });
  unit.after(() => { finishWrite(installationReceipt(local)); });
  const state = await fixture(unit, {
    catalog: [entry(0)], installations: [local],
    management: async (input) => { calls.push(input); return write; },
  });
  await enterInstalled(state);
  const selected = named(state.target, `查看 ${local.name} 详情`).closest<HTMLElement>('article[data-studio-card]'); assert.ok(selected);
  const toggle = named(selected, `启用 ${local.name}`);
  assert.equal(toggle.getAttribute('aria-checked'), 'true');
  const reads = state.queries.map((query) => query.toString());
  await click(toggle);
  assert.equal(calls.length, 1);
  assert.equal((calls[0] as { action?: string }).action, 'installation');
  assert.equal((calls[0] as { operation?: string }).operation, 'disable');
  const waiting = named(selected, `启用 ${local.name}`);
  assert.equal(waiting.getAttribute('aria-checked'), 'true');
  assert.equal(waiting.getAttribute('aria-busy'), 'true');
  assert.equal(waiting.disabled, true);
  await click(waiting);
  assert.equal(calls.length, 1, '等待中的同一输入不能重复提交');
  await state.updateDirectory([{ ...local, enabled: false, status: 'installed' }]);
  assert.equal(named(selected, `启用 ${local.name}`).getAttribute('aria-checked'), 'true', '晚到目录状态不能越过在途请求改变待确认开关');
  await act(async () => { rejectWrite(new Error('管理响应未确认，需重新读取')); await new Promise<void>((resolve) => setImmediate(resolve)); });
  assert.equal(selected.querySelector('[role="switch"]'), null);
  const recheck = named(selected, `检查 ${local.name} 状态`);
  assert.equal(state.target.querySelector('section[role="region"]'), null, '启停与检查均不进入详情');
  await click(recheck); await state.flush();
  assert.equal(named(selected, `启用 ${local.name}`).getAttribute('aria-checked'), 'false');
  assert.equal(state.writes(), 1, '显式检查仅刷新真实状态，不重发启停');
  assert.equal(calls.length, 1);
  assert.deepEqual(state.queries.map((query) => query.toString()), reads);
  assert.equal(state.network(), 0);
});

test('停止等待启停后保持待确认，晚到结果不会替代显式核查或重发管理操作', async (unit) => {
  const local = installation(0);
  const calls: unknown[] = [];
  let finishWrite: (value: HostResult<JsonValue>) => void = () => { throw new Error('启停响应尚未建立'); };
  const write = new Promise<HostResult<JsonValue>>((resolve) => { finishWrite = resolve; });
  unit.after(() => { finishWrite(installationReceipt(local)); });
  const state = await fixture(unit, {
    catalog: [entry(0)], installations: [local],
    management: async (input) => { calls.push(input); return write; },
  });
  await enterInstalled(state);
  const selected = named(state.target, `查看 ${local.name} 详情`).closest<HTMLElement>('article[data-studio-card]'); assert.ok(selected);
  await click(named(selected, `启用 ${local.name}`));
  assert.equal(named(selected, `启用 ${local.name}`).getAttribute('aria-busy'), 'true');
  await click(named(state.document, `停止等待 ${local.name} 启停`)); await state.flush();
  assert.equal(selected.querySelector('[role="switch"]'), null);
  assert.ok(named(selected, `检查 ${local.name} 状态`));
  const disabled = { ...local, enabled: false, status: 'installed' as const };
  await state.updateDirectory([disabled]);
  await act(async () => { finishWrite(installationReceipt(disabled)); await new Promise<void>((resolve) => setImmediate(resolve)); });
  assert.equal(selected.querySelector('[role="switch"]'), null, '晚到响应与被动目录事件都不能跳过待确认核查');
  assert.ok(named(selected, `检查 ${local.name} 状态`));
  await click(named(selected, `检查 ${local.name} 状态`)); await state.flush();
  assert.equal(named(selected, `启用 ${local.name}`).getAttribute('aria-checked'), 'false');
  assert.equal(calls.length, 1);
  assert.equal(state.writes(), 1);
  assert.equal(state.target.querySelector('section[role="region"]'), null);
  assert.equal(state.network(), 0);
});

test('两插件启停各自等待，停止一项不会禁用、取消或清除另一项状态', async (unit) => {
  const first = installation(0), second = installation(1);
  const calls: unknown[] = [];
  let finishFirst: (value: HostResult<JsonValue>) => void = () => undefined;
  let finishSecond: (value: HostResult<JsonValue>) => void = () => undefined;
  const firstWrite = new Promise<HostResult<JsonValue>>((resolve) => { finishFirst = resolve; });
  const secondWrite = new Promise<HostResult<JsonValue>>((resolve) => { finishSecond = resolve; });
  unit.after(() => { finishFirst(installationReceipt(first)); finishSecond(installationReceipt(second)); });
  const state = await fixture(unit, {
    catalog: [entry(0), entry(1)], installations: [first, second],
    management: async (input) => {
      calls.push(input);
      const request = input as { action?: string; operation?: string; id?: string };
      assert.equal(request.action, 'installation');
      assert.equal(request.operation, 'disable');
      assert.ok(request.id === first.id || request.id === second.id);
      return request.id === first.id ? firstWrite : secondWrite;
    },
  });
  await enterInstalled(state);
  const firstCard = named(state.target, `查看 ${first.name} 详情`).closest<HTMLElement>('article[data-studio-card]'); assert.ok(firstCard);
  const secondCard = named(state.target, `查看 ${second.name} 详情`).closest<HTMLElement>('article[data-studio-card]'); assert.ok(secondCard);
  await click(named(firstCard, `启用 ${first.name}`));
  assert.equal(named(firstCard, `启用 ${first.name}`).getAttribute('aria-busy'), 'true');
  assert.equal(named(secondCard, `启用 ${second.name}`).disabled, false, '第一项在途不能全局禁用第二项');
  await click(named(secondCard, `启用 ${second.name}`));
  for (const [resource, surface] of [[first, firstCard], [second, secondCard]] as const) {
    const toggle = named(surface, `启用 ${resource.name}`);
    assert.equal(toggle.getAttribute('aria-checked'), 'true');
    assert.equal(toggle.getAttribute('aria-busy'), 'true');
    assert.equal(toggle.disabled, true);
    await click(toggle);
  }
  assert.equal(calls.length, 2, '每个身份只提交一次，两项可以同时在途');
  await click(named(state.document, `停止等待 ${first.name} 启停`)); await state.flush();
  assert.equal(firstCard.querySelector('[role="switch"]'), null);
  assert.ok(named(firstCard, `检查 ${first.name} 状态`));
  assert.equal(named(secondCard, `启用 ${second.name}`).getAttribute('aria-busy'), 'true', '停止第一项不能取消第二项等待');
  const stoppedSecond = { ...second, enabled: false, status: 'installed' as const };
  await state.updateDirectory([first, stoppedSecond]);
  await act(async () => { finishSecond(installationReceipt(stoppedSecond)); await new Promise<void>((resolve) => setImmediate(resolve)); });
  await state.flush();
  const completedSecond = named(secondCard, `启用 ${second.name}`);
  assert.equal(completedSecond.getAttribute('aria-checked'), 'false');
  assert.notEqual(completedSecond.getAttribute('aria-busy'), 'true');
  assert.equal(completedSecond.disabled, false);
  assert.equal(firstCard.querySelector('[role="switch"]'), null, '另一项成功不能清除第一项待确认');
  await act(async () => { finishFirst(installationReceipt({ ...first, enabled: false, status: 'installed' })); await new Promise<void>((resolve) => setImmediate(resolve)); });
  assert.ok(named(firstCard, `检查 ${first.name} 状态`));
  assert.equal(named(secondCard, `启用 ${second.name}`).getAttribute('aria-checked'), 'false');
  assert.equal(calls.length, 2); assert.equal(state.writes(), 2);
  assert.equal(state.target.querySelector('section[role="region"]'), null);
  assert.equal(state.network(), 0);
});

test('安装目录公共读取失败只显示一次，未知条目仍可查看并独立只读核对', async (unit) => {
  const local = installation(0);
  const unknown = {
    id: 'test.directory_unknown', title: '目录核对插件', version: '1.0.0',
    phase: 'loading', error: null, source: '',
  };
  let snapshotReads = 0;
  const state = await fixture(unit, {
    catalog: [], installations: [local], serverDirectoryError: '单元服务器插件目录读取失败',
    bundled: () => { snapshotReads++; return [unknown]; },
  });
  await enterInstalled(state);
  const directoryAlert = () => {
    const alerts = state.target.querySelectorAll('[data-marketplace-directory-alert]');
    assert.equal(alerts.length, 1, '公共目录故障仅保留一处反馈');
    assert.equal(alerts[0]?.getAttribute('role'), 'alert');
    assert.match(alerts[0]?.textContent ?? '', /安装目录读取失败/u);
    assert.equal((state.target.textContent ?? '').match(/安装目录读取失败/gu)?.length, 1);
    assert.doesNotMatch(state.target.textContent ?? '', /安装目录尚未确认/u, '底部不再重复公共故障');
  };
  directoryAlert();
  assert.deepEqual(new Set(rowNames(state.target)), new Set([local.name, unknown.title]),
    '服务器读取失败不移除仍可读取的浏览器与随附目录条目');
  const title = named(state.target, `查看 ${unknown.title} 详情`);
  const selected = title.closest<HTMLElement>('article[data-studio-card]'); assert.ok(selected);
  const actions = selected.querySelector<HTMLElement>('[data-marketplace-card-actions]'); assert.ok(actions);
  assert.equal(actions.getAttribute('aria-label'), `${unknown.title} 操作`);
  assert.equal(selected.querySelector('[role="switch"]'), null, '公共故障和未知状态不能伪造启停值');
  assert.equal((selected.textContent ?? '').match(/未确认/gu)?.length, 1, '每个未知条目仅有一个状态标记');
  assert.doesNotMatch(selected.textContent ?? '', /待确认|启停结果待确认/u);
  const check = named(actions, `检查 ${unknown.title} 状态`);
  assert.equal(check.textContent?.trim(), '检查状态');
  assert.equal(check.disabled, false);
  const manage = named(actions, `管理 ${unknown.title}`);
  await click(manage);
  const detail = state.target.querySelector<HTMLElement>(`section[role="region"][aria-label="${unknown.title} 详情"]`);
  assert.ok(detail, '目录故障不阻止查看保留条目的详情');
  assert.equal(state.writes(), 0);
  await click(named(detail, '返回市场目录'));
  assert.equal(detail.isConnected, false);
  assert.equal(state.document.activeElement === manage, true, '返回同一卡的本次管理入口');
  assert.equal(selected.isConnected, true);
  directoryAlert();
  const before = snapshotReads;
  await click(check); await state.flush();
  assert.ok(snapshotReads > before, '检查状态真实刷新浏览器快照');
  assert.equal(state.target.querySelector('section[role="region"]'), null, '检查状态不打开详情');
  assert.equal(selected.querySelector('[role="switch"]'), null, '读回仍未知时继续保留未知状态');
  assert.equal((selected.textContent ?? '').match(/未确认/gu)?.length, 1);
  directoryAlert();
  assert.equal(state.writes(), 0, '查看与检查不重发启停、安装或其它管理操作');
  assert.equal(state.network(), 0);
});

test('初始未知随附插件没有启停记录时，首次检查仍真实只读刷新并恢复已知开关', async (unit) => {
  const initial = {
    id: 'test.unknown', title: '状态未确认插件', version: '1.0.0',
    phase: 'loading', error: null, source: '',
  };
  let current: JsonValue = initial, snapshotReads = 0;
  const state = await fixture(unit, {
    catalog: [], installations: [],
    bundled: () => { snapshotReads++; return [current]; },
  });
  await enterInstalled(state);
  const selected = named(state.target, `查看 ${initial.title} 详情`).closest<HTMLElement>('article[data-studio-card]'); assert.ok(selected);
  assert.equal(selected.querySelector('[role="switch"]'), null);
  const check = named(selected, `检查 ${initial.title} 状态`);
  assert.equal(check.disabled, false);
  assert.equal(state.writes(), 0, '初始未知状态不需要先发起任何启停操作');
  const before = snapshotReads;
  current = { ...initial, phase: 'loaded' };
  await click(check); await state.flush();
  assert.ok(snapshotReads > before, '首次检查必须读取真实目录，不能因为没有操作记录而直接返回');
  const known = named(selected, `启用 ${initial.title}`);
  assert.equal(known.getAttribute('role'), 'switch');
  assert.equal(known.getAttribute('aria-checked'), 'true');
  assert.notEqual(known.getAttribute('aria-busy'), 'true');
  assert.equal(state.target.querySelector('section[role="region"]'), null);
  assert.equal(state.writes(), 0, '检查仅刷新状态，不提交启停或安装写入');
  assert.equal(state.network(), 0);
});

test('更新详情期间外部已升至目标版本使原入口消失，返回只聚焦同卡标题', async (unit) => {
  const local = installation(0), other = installation(1);
  const release = entry(0, '2.0.0');
  const state = await fixture(unit, { catalog: [release, entry(1)], installations: [local, other] });
  await enterInstalled(state);
  const title = named(state.target, `查看 ${local.name} 详情`);
  const selected = title.closest<HTMLElement>('article[data-studio-card]'); assert.ok(selected);
  const otherTitle = named(state.target, `查看 ${other.name} 详情`);
  const update = named(selected, `更新 ${local.name} 至 v2.0.0`);
  await click(update);
  const detail = state.target.querySelector<HTMLElement>(`section[role="region"][aria-label="${local.name} 详情"]`); assert.ok(detail);
  assert.equal(state.writes(), 0);
  await state.updateDirectory([{ ...local, version: '2.0.0', revision: 'e'.repeat(64) }, other]);
  assert.equal(selected.querySelector(`button[aria-label="更新 ${local.name} 至 v2.0.0"]`), null,
    '真实安装已达到目标版本后不再提供原更新入口');
  assert.equal(update.isConnected, false, '原触发消失后才启用同卡标题兜底');
  await click(named(detail, '返回市场目录'));
  assert.equal(detail.isConnected, false);
  assert.equal(state.document.activeElement === title, true, '返回必须聚焦同资源标题，不能停在body或另一资源');
  assert.equal(state.document.activeElement === otherTitle, false);
  assert.equal(title.isConnected, true);
  assert.equal(state.writes(), 0, '本场景外部安装变化和返回均不发起安装');
  assert.equal(state.network(), 0);
});
