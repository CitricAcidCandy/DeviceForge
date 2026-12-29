import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, type ReactNode } from 'react';
import { JSDOM } from 'jsdom';
import type { MarketplaceEntry } from '../plugins/marketplace/src/model/types/index.ts';
import type { PluginConfigurationTarget, PluginConfigurationView } from '../plugins/marketplace/src/workbench/configuration.ts';
import type { JsonValue } from '../src/plugin-sdk/index.ts';
import { marketContext } from '../plugins/marketplace/tests/context.ts';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

const entry: MarketplaceEntry = {
  metadata_version: 1, id: 'studio.operations', name: '操作测试插件', kind: 'plugin', version: '1.0.0',
  summary: '检查操作状态', description: '', keywords: [], categories: [], applies_to: ['deviceforge'],
  supports_mcp: 'none', supports_agent: false, restart_policy: 'none', platforms: [], architectures: [],
  details: { plugin_kind: 'browser' }, resource_id: 'a'.repeat(64), source: 'https://unit.example.test', sourceName: '单元目录',
};

function configuration(revision = 'r1'): PluginConfigurationView {
  return { kind: 'browser', id: entry.id, definition: { version: 1,
    schema: { type: 'object', properties: { path: { type: 'string', title: '工具路径' } } },
    defaults: { path: '' }, apply_policy: 'next_invocation' }, values: { path: '已读取的路径' },
    revision, appliedRevision: revision, pendingReload: false, compatible: true, fieldErrors: [], source: 'managed' };
}

async function fixture(unit: TestContext, options: Parameters<typeof marketContext>[0] = {}) {
  const parser = registerCompositionStartupImports();
  assert.deepEqual(parser.diagnostics, []);
  const browser = new JSDOM('<!doctype html><html><body><main></main></body></html>', { url: 'http://127.0.0.1:7031/', pretendToBeVisual: true });
  const w = browser.window;
  w.HTMLElement.prototype.scrollIntoView = () => {};
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({ window: w, document: w.document, navigator: w.navigator,
    HTMLElement: w.HTMLElement, Element: w.Element, Node: w.Node, NodeFilter: w.NodeFilter,
    HTMLInputElement: w.HTMLInputElement, HTMLButtonElement: w.HTMLButtonElement, HTMLFormElement: w.HTMLFormElement,
    HTMLSelectElement: w.HTMLSelectElement, DocumentFragment: w.DocumentFragment, MutationObserver: w.MutationObserver,
    CustomEvent: w.CustomEvent, Event: w.Event, KeyboardEvent: w.KeyboardEvent, FocusEvent: w.FocusEvent,
    getComputedStyle: w.getComputedStyle.bind(w), requestAnimationFrame: w.requestAnimationFrame.bind(w),
    cancelAnimationFrame: w.cancelAnimationFrame.bind(w), IS_REACT_ACT_ENVIRONMENT: true })) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  unit.mock.method(globalThis, 'fetch', async () => { throw new Error('操作单元禁止真实网络'); });
  const { installPublicUi } = await import('../src/app/public-ui.ts');
  const removeUi = installPublicUi();
  const context = marketContext(options);
  const { createMarketplace } = await import('../plugins/marketplace/src/model/index.ts');
  const marketplace = createMarketplace(async () => Response.json({ entries: [], total: 0, offset: 0, limit: 24 }), { storage: null });
  const { createMarketplaceServices } = await import('../plugins/marketplace/src/workbench/services.ts');
  const services = createMarketplaceServices(context, marketplace);
  const { createRoot } = await import('react-dom/client');
  const container = w.document.querySelector('main'); assert.ok(container);
  const root = createRoot(container);
  unit.after(async () => {
    try { await act(async () => { root.unmount(); }); await marketplace.dispose(); }
    finally {
      await removeUi(); parser.dispose(); browser.window.close();
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });
  return { services, context, document: w.document, render: async (element: ReactNode) => { await act(async () => { root.render(element); }); } };
}

function named(document: Document, label: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => (item.getAttribute('aria-label') ?? item.textContent?.trim()) === label);
  assert.ok(button, `缺少操作：${label}`); return button;
}

async function click(button: HTMLButtonElement) { await act(async () => { button.click(); }); }

test('配置隐藏后保留草稿并锁定写入，重新读取后才允许使用新修订保存', async (unit) => {
  const state = await fixture(unit);
  const { ConfigurationOperation } = await import('../plugins/marketplace/src/workbench/studio/operations/configuration.tsx');
  let reads = 0, writes = 0;
  let saveSignal: AbortSignal | undefined;
  unit.mock.method(state.services.pluginConfigurations, 'get', async () => configuration(`r${++reads}`));
  unit.mock.method(state.services.pluginConfigurations, 'save', async (_target: PluginConfigurationTarget, revision: string, _values: JsonValue, signal: AbortSignal) => {
    writes++; saveSignal = signal; assert.equal(revision, writes === 1 ? 'r1' : 'r2');
    return writes === 1 ? await new Promise<PluginConfigurationView>(() => {}) : configuration('r3');
  });
  const render = (visible: boolean) => state.render(createElement(ConfigurationOperation, {
    services: state.services, market: { installations: [], refresh() {} }, entry, visible, onClose() {},
  }));
  await render(true);
  const before = state.document.querySelector<HTMLInputElement>('input'); assert.ok(before);
  const draft = before.value;
  await click(named(state.document, '保存配置'));
  await render(false); assert.equal(saveSignal?.aborted, true);
  await render(true);
  assert.equal(state.document.querySelector<HTMLInputElement>('input')?.value, draft);
  assert.equal(named(state.document, '保存配置').disabled, true);
  await click(named(state.document, '保存配置')); assert.equal(writes, 1); assert.equal(reads, 1);
  await click(named(state.document, '重新读取')); assert.equal(reads, 2);
  assert.equal(named(state.document, '保存配置').disabled, false);
  await click(named(state.document, '保存配置')); assert.equal(writes, 2);
});

test('配置写入结果不明时展示日志并禁止以旧修订再次保存', async (unit) => {
  const state = await fixture(unit);
  const { ConfigurationOperation } = await import('../plugins/marketplace/src/workbench/studio/operations/configuration.tsx');
  const { ApiError } = await import('../plugins/marketplace/src/workbench/api/index.ts');
  let writes = 0;
  unit.mock.method(state.services.pluginConfigurations, 'get', async () => configuration());
  unit.mock.method(state.services.pluginConfigurations, 'save', async () => { writes++; throw new ApiError('protocol', 'write_unknown', '写入结果未确认', null, 'config-write-log'); });
  await state.render(createElement(ConfigurationOperation, { services: state.services,
    market: { installations: [], refresh() {} }, entry, visible: true, onClose() {} }));
  await click(named(state.document, '保存配置'));
  assert.match(state.document.body.textContent ?? '', /写入结果未确认/);
  assert.match(state.document.body.textContent ?? '', /config-write-log/);
  assert.equal(named(state.document, '保存配置').disabled, true);
  await click(named(state.document, '保存配置')); assert.equal(writes, 1);
});

test('市场只提交缺失闭包，复用已安装项；配置未完成和安装失败不能报告成功', async unit => {
  const { services } = await fixture(unit);
  const { resolvePlan, installPlan } = await import('../plugins/marketplace/src/workbench/dependencies/graph.ts');
  const source = services.marketplace.currentUrl();
  const plugin = (id: string, required: string[] = []): MarketplaceEntry => ({
    ...entry, id, name: id, source, details: { release_format_version: 2, dependencies: {
      format_version: 1, dependencies: [], plugins: required.map(id => ({ id, name: id, purpose: '测试' })),
    } },
  });
  const items = [plugin('b', ['c', 'reused']), plugin('c', ['reused']), plugin('reused'), plugin('unrelated')];
  unit.mock.method(services.marketplace, 'search', async () => ({ entries: items, offset: 0, limit: 100, total: items.length }));
  const edge = { parent: 'a', id: 'b', kind: 'plugin', installed: false, source: 'market', version: '1.0.0' };
  unit.mock.method(services.client, 'call', async (_endpoint: unknown, input: { candidates: MarketplaceEntry[] }) => {
    const ids = input.candidates.map(item => item.id);
    const full = ids.length > 1;
    assert.deepEqual(ids, full ? ['a', 'b', 'c'] : ['a']);
    return { data: { edges: [edge, { ...edge, installed: true, id: 'reused' }, ...(full ? [{ ...edge, parent: 'b', id: 'c' }] : [])],
      install_order: full ? ['c', 'b'] : [], ready: false, reverse: [], issues: [] } };
  });
  const signal = new AbortController().signal;
  const plan = await resolvePlan(services, plugin('a', ['b', 'reused']), true, [], signal);
  assert.deepEqual(plan.entries.map(item => item.id), ['c', 'b']);
  const installed: string[] = [];
  unit.mock.method(services.installed, 'snapshot', () => ({ known: true, serverPackages: [], browser: { installations: [], packages: [] } }));
  unit.mock.method(services.installed, 'refresh', async () => {});
  unit.mock.method(services.installations, 'install', async ({ releaseId }: { releaseId: string }) => {
    installed.push(releaseId);
    return { id: releaseId, version: '1.0.0', enabled: true, status: 'configuration_required' };
  });
  await assert.rejects(installPlan(services, plan, signal), /需前往配置/);
  assert.deepEqual(installed, ['c']);
});

test('依赖树展开、可选勾选、反向影响和降级状态由宿主图驱动', async unit => {
  const plugin = { id: 'bridge', parent: entry.id, name: '自动化', kind: 'plugin', status: 'missing', required: false,
    version_requirement: '>=0.3.2', purpose: '核对', services: ['bridge.api@1'], extension_points: [],
    version: null, fallback: '展示 JSON', source: 'market', enabled: false, installed: false, compatible: false,
    runtime_ready: false, services_available: false };
  const graph = { ready: true, issues: [], reverse: ['consumer'], install_order: [],
    edges: [plugin, { ...plugin, kind: 'bundled', parent: plugin.id, id: 'core', name: '运行库', status: 'ready', required: true }] };
  const requests: unknown[] = [];
  const state = await fixture(unit, { request: async input => {
    if (input.method === 'POST') {
      requests.push(input.body);
      return { data: graph, logId: null };
    }
    return { data: { target: { kind: 'browser', id: entry.id }, revision: 'rev', dependencies: [], ready: true, graph,
      repair_plan: { issues: [], actions: [] } }, logId: null };
  } });
  const { DependenciesOperation } = await import('../plugins/marketplace/src/workbench/studio/operations/dependencies.tsx');
  await state.render(createElement(DependenciesOperation, {
    services: state.services, market: { refresh() {} }, entry, visible: true, onClose() {},
  }));
  assert.match(state.document.body.textContent ?? '', /可选.*未安装.*bridge.api@1.*展示 JSON.*consumer/s);
  assert.doesNotMatch(state.document.body.textContent ?? '', /此插件没有声明依赖/);
  await click(named(state.document, '展开 自动化'));
  assert.match(state.document.body.textContent ?? '', /运行库.*内置库/s);
  await click(named(state.document, '同时安装 自动化'));
  assert.deepEqual((requests.at(-1) as { selected: string[] }).selected, ['bridge']);
});

test('依赖初始隐藏不读取，取消未完成读取后重入仍可手动获取状态', async (unit) => {
  let requests = 0, activeSignal: AbortSignal | undefined;
  const state = await fixture(unit, { request: async (input, signal) => {
    assert.ok(!input.method || input.method === 'GET'); requests++; activeSignal = signal;
    if (requests === 1) return await new Promise<never>(() => {});
    return { data: { target: { kind: 'browser', id: entry.id }, revision: 'dependencies-1', dependencies: [], ready: true,
      repair_plan: { issues: [], actions: [] } }, logId: 'dependencies-read' };
  } });
  const { DependenciesOperation } = await import('../plugins/marketplace/src/workbench/studio/operations/dependencies.tsx');
  const render = (visible: boolean) => state.render(createElement(DependenciesOperation, {
    services: state.services, market: { refresh() {} }, entry, visible, onClose() {},
  }));
  await render(false); assert.equal(requests, 0);
  await render(true); assert.equal(requests, 1);
  await render(false); assert.equal(activeSignal?.aborted, true);
  await render(true); assert.equal(requests, 1);
  assert.equal(named(state.document, '读取状态').disabled, false);
  await click(named(state.document, '读取状态')); assert.equal(requests, 2);
  assert.doesNotMatch(state.document.body.textContent ?? '', /必需依赖已就绪/);
  assert.match(state.document.body.textContent ?? '', /此插件没有声明依赖/);
});

test('依赖修复优先展示手动配置项，保留就绪版本且不显示零项安装', async (unit) => {
  const { dependency } = await import('./plugin-dependencies-fixtures.ts');
  const dependencies = [
    dependency({ id: 'adb', name: 'ADB', status: 'ready', version: '36.0.0' }),
    dependency({ id: 'scrcpy', name: '投屏工具', status: 'incompatible', source: 'local', version: '3.3.1', version_requirement: '=3.3.4', installable: false }),
    dependency({ id: 'server', name: '投屏服务', status: 'incompatible', version_requirement: '=3.3.4', installable: false }),
    dependency({ id: 'missing', name: '未发现的工具', installable: false }),
  ];
  const state = await fixture(unit, { request: async () => ({
    data: { target: { kind: 'browser', id: entry.id }, revision: 'dependencies-1', dependencies, ready: false,
      repair_plan: { issues: [], actions: [] } }, logId: 'manual',
  }) });
  const { DependenciesOperation } = await import('../plugins/marketplace/src/workbench/studio/operations/dependencies.tsx');
  await state.render(createElement(DependenciesOperation, {
    services: state.services, market: { refresh() {} }, entry, visible: true, onClose() {},
  }));
  const groups = state.document.querySelectorAll('[aria-label="未就绪的必需依赖"]');
  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.querySelectorAll('article').length, 3);
  assert.match(groups[0]?.textContent ?? '', /scrcpy.*3\.3\.1.*插件本地.*=3\.3\.4.*server.*未确认.*missing.*未找到/s);
  assert.match(state.document.body.textContent ?? '', /已就绪 1 \/ 4.*ADB.*36\.0\.0.*3 项必需依赖需在后端电脑手动配置/s);
  assert.doesNotMatch(state.document.body.textContent ?? '', /安装必需依赖/);
  assert.equal(named(state.document, '重新检测').disabled, false);
});

test('依赖旧版视图保留安装入口，经典和 Studio 均不推断策略', async (unit) => {
  const dependencies = [{ id: 'gemini', name: 'Gemini', version_requirement: '>=2', required: true,
    status: 'missing', source: null, version: null, installable: true, message: null }];
  const state = await fixture(unit, { request: async () => ({
    data: { target: { kind: 'browser', id: entry.id }, revision: 'legacy', dependencies, ready: false }, logId: 'legacy-read',
  }) });
  const { DependenciesOperation } = await import('../plugins/marketplace/src/workbench/studio/operations/dependencies.tsx');
  const { PluginDependencies } = await import('../plugins/marketplace/src/workbench/components/PluginDependencies/index.tsx');
  const verify = () => {
    assert.doesNotMatch(state.document.body.textContent ?? '', /自动管理|优先手动|强制指定|修复建议|undefined/);
    assert.equal(named(state.document, '安装此依赖 Gemini').disabled, false);
  };
  await state.render(createElement(DependenciesOperation, {
    services: state.services, market: { refresh() {} }, entry, visible: true, onClose() {},
  }));
  verify();
  await state.render(createElement(PluginDependencies, {
    client: state.services.client, target: { kind: 'browser', id: entry.id }, name: entry.name, onClose() {},
  }));
  verify();
});

test('依赖修复确认仅对当前打开的状态有效，同修订刷新也须重新确认', async (unit) => {
  const { dependency } = await import('./plugin-dependencies-fixtures.ts');
  const writes: unknown[] = [];
  let reads = 0;
  const state = await fixture(unit, { request: async (input) => {
    if (input.method === 'POST') {
      writes.push({ path: input.path, body: input.body });
      return await new Promise<never>(() => {});
    }
    reads++;
    return { data: {
      target: { kind: 'release', id: 'gemini' }, revision: 'same', ready: false,
      dependencies: [dependency({ id: 'gemini', name: 'Gemini', policy: 'pinned', has_user_override: true,
        status: 'incompatible', installable: false })],
      repair_plan: {
        issues: [{ dependency_id: 'gemini', code: 'configured_version_incompatible',
          current_version: '1.0', required_version: '>=2', message: '手动版本过旧' }],
        actions: [{ kind: 'switch_to_managed', label: '切换到托管版本', dependency_ids: ['gemini'],
          preserve_user_config: true, requires_confirmation: true }],
      },
    }, logId: 'repair-read' };
  } });
  const { DependenciesOperation } = await import('../plugins/marketplace/src/workbench/studio/operations/dependencies.tsx');
  const render = (visible: boolean) => state.render(createElement(DependenciesOperation, {
    services: state.services, market: { refresh() {} }, entry, visible, onClose() {},
  }));
  const text = () => state.document.body.textContent ?? '';
  const choose = () => click(named(state.document, '切换到托管版本'));
  await render(true);
  assert.match(text(), /当前 1\.0，要求 >=2.*手动版本过旧.*强制指定/s);
  assert.doesNotMatch(text(), /需在后端电脑手动配置/);
  await choose();
  assert.match(text(), /将保留原手动配置/);
  assert.equal(state.document.activeElement?.getAttribute('role'), 'alert');
  await act(async () => {
    state.document.activeElement?.dispatchEvent(new state.document.defaultView!.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  assert.equal(state.document.activeElement, named(state.document, '切换到托管版本'));
  assert.doesNotMatch(text(), /确认执行/);
  await choose();
  await click(named(state.document, '取消'));
  assert.equal(state.document.activeElement, named(state.document, '切换到托管版本'));
  assert.doesNotMatch(text(), /确认执行/);
  await choose();
  await render(false);
  await render(true);
  assert.doesNotMatch(text(), /确认执行/);
  await choose();
  await click(named(state.document, '读取状态'));
  assert.equal(reads, 2);
  assert.doesNotMatch(text(), /确认执行/);
  await choose();
  assert.equal(writes.length, 0);
  await click(named(state.document, '确认执行'));
  assert.deepEqual(writes, [{ path: '/api/v2/plugin-dependencies/release/gemini/repair',
    body: { expected_revision: 'same', action: 'switch_to_managed', dependency_ids: ['gemini'] } }]);
  assert.match(text(), /正在执行依赖修复/);
  assert.equal(named(state.document, '切换到托管版本').disabled, true);
  await click(named(state.document, '停止等待'));
  assert.doesNotMatch(text(), /确认执行/);
  assert.equal(named(state.document, '切换到托管版本').disabled, true);
});

test('依赖安装计划只提交一次修复，保留可选项入口并在成功后同步市场', async (unit) => {
  const { dependency } = await import('./plugin-dependencies-fixtures.ts');
  const writes: unknown[] = [];
  let refreshes = 0;
  const state = await fixture(unit, { request: async input => {
    if (input.method === 'POST') writes.push({ path: input.path, body: input.body });
    if (input.path.includes('/events')) return { data: [], logId: 'events' };
    if (input.method === 'POST' || input.path.includes('/jobs/')) {
      return { data: { id: 'repair-job', status: 'succeeded', operation: 'dependency.repair', input: {}, created_at: 1, result: null }, logId: 'job' };
    }
    const ready = writes.length > 0;
    return { data: { target: { kind: 'browser', id: entry.id }, revision: ready ? 'r2' : 'r1', ready,
      dependencies: [dependency({ status: ready ? 'ready' : 'missing', has_user_override: true }),
        dependency({ id: 'extra', name: '附加工具', required: false, policy: 'prefer' })],
      repair_plan: { issues: [], actions: ready ? [] : [{ kind: 'install_required', label: '安装缺失依赖',
        dependency_ids: ['adb'], requires_confirmation: false, preserve_user_config: true }] },
    }, logId: 'read' };
  } });
  const sync = unit.mock.method(state.services, 'afterDependencies', async () => {});
  const { DependenciesOperation } = await import('../plugins/marketplace/src/workbench/studio/operations/dependencies.tsx');
  await state.render(createElement(DependenciesOperation, {
    services: state.services, market: { refresh() { refreshes++; } }, entry, visible: true, onClose() {},
  }));
  assert.doesNotMatch(state.document.body.textContent ?? '', /安装必需依赖|安装此依赖/);
  assert.equal(named(state.document, '安装可选依赖 附加工具').disabled, false);
  await click(named(state.document, '安装缺失依赖'));
  assert.deepEqual(writes, [{ path: `/api/v2/plugin-dependencies/browser/${entry.id}/repair`,
    body: { expected_revision: 'r1', action: 'install_required', dependency_ids: ['adb'] } }]);
  assert.equal(sync.mock.callCount(), 1, state.document.body.textContent ?? '');
  assert.equal(refreshes, 1);
  assert.match(state.document.body.textContent ?? '', /已就绪 · 自动管理.*已保留原手动配置.*优先手动/s);
  assert.equal(state.document.querySelector('[aria-label="依赖修复计划"]'), null);
});

test('界面扩展仅在可见时读取订阅，展示待挂载与贡献错误并在隐藏时释放', async (unit) => {
  let snapshots = 0, broken = false;
  const state = await fixture(unit, { call: async () => {
    snapshots++;
    if (broken) return { data: {}, logId: 'ui-directory-error' };
    return { logId: 'ui-directory-read', data: { snapshotVersion: 1, revision: snapshots,
      slots: { known: true, entries: [{ id: 'tools.dock', modes: ['append'], ready: false }] },
      points: { known: true, definitions: [], contributions: [{ id: 'failed.panel',
        point: { id: 'studio.panel', version: '1' }, order: 0, mode: 'append', provider: { pluginId: entry.id, generation: 1 },
        state: 'invalid', reason: 'data_invalid', selected: false }] },
      ui: { known: true, catalog: { pages: [], workspaces: [], views: [] }, instances: [] } } };
  } });
  assert.ok(state.context.extensions);
  unit.mock.method(state.context.extensions, 'catalog', () => ({ components: [
    { id: 'waiting.panel', title: '测试面板', slot: 'tools.dock', pluginId: entry.id, generation: 1, mode: 'append' },
  ], modules: [], commands: [], services: [] }));
  const { ResourcesAudit } = await import('../plugins/marketplace/src/workbench/studio/operations/resources-audit.tsx');
  const render = (visible: boolean) => state.render(createElement(ResourcesAudit, { services: state.services, visible }));
  await render(false); assert.equal(snapshots, 0); assert.equal(state.context.listenerCount(), 0);
  await render(true); assert.equal(snapshots, 1); assert.equal(state.context.listenerCount(), 2);
  assert.match(state.document.body.textContent ?? '', /测试面板.*等待挂载点就绪/);
  assert.match(state.document.body.textContent ?? '', /贡献校验未通过/);
  assert.match(state.document.body.textContent ?? '', /当前未挂载不代表名称无效/);
  assert.match(state.document.body.textContent ?? '', /宿主未提供扩展面目录/);
  broken = true;
  await act(async () => { state.context.emitHostEvent('host.ui-directory.changed'); });
  assert.equal(snapshots, 2); assert.match(state.document.body.textContent ?? '', /ui-directory-error/);
  await render(false); assert.equal(state.context.listenerCount(), 0);
  await act(async () => { state.context.emitHostEvent('host.ui-directory.changed'); state.context.emitHostEvent('host.plugins.changed'); });
  assert.equal(snapshots, 2);
});

test('界面扩展按版本列出全部扩展面，按需读取契约，区分注册和挂载诊断', async (unit) => {
  const provider = { pluginId: 'studio.owner', generation: 2 };
  const surface = { id: 'studio.owner.tools', version: '1' };
  const definition = { ...surface, title: '常用操作', description: null, provider, available: true, reason: null,
    contextSchema: { type: 'object', required: ['mode'] }, accepts: [{ kind: 'action', dataSchema: true }],
    features: ['surface.conditions@1'], requirements: [{ kind: 'permission', id: 'example.read' }] };
  const contribution = { id: 'example.action', title: '示例操作', kind: 'action', surface, provider, state: 'active', reason: null };
  const presentation = { surface, presenter: provider, layout: 'menu',
    entries: [{ id: contribution.id, state: 'unavailable', reason: 'condition_false' }] };
  const surfaces = { known: true, definitions: [definition, { ...definition, id: 'studio.owner.empty', title: '空扩展面' }],
    contributions: [contribution, { ...contribution, id: 'example.old', surface: { ...surface, version: '2' },
      state: 'version_mismatch', reason: 'version_mismatch' }] };
  const base = { snapshotVersion: 1, revision: 1, slots: { known: true, entries: [] },
    points: { known: true, definitions: [], contributions: [] },
    ui: { known: true, catalog: { pages: [], workspaces: [], views: [] }, instances: [] } };
  let snapshots = 0;
  const state = await fixture(unit, { call: async () => {
    snapshots++;
    if (snapshots === 2) state.context.emitHostEvent('host.ui-directory.changed', { revision: 2 });
    return { data: { ...base, revision: snapshots, surfaces: snapshots === 1 ? surfaces : { ...surfaces, presentations: [presentation] } }, logId: null };
  } });
  const { ResourcesAudit } = await import('../plugins/marketplace/src/workbench/studio/operations/resources-audit.tsx');
  await state.render(createElement(ResourcesAudit, { services: state.services, visible: true }));
  const section = state.document.querySelector('[aria-label="扩展面目录"]'); assert.ok(section);
  assert.match(section.textContent ?? '', /宿主未提供挂载状态/);
  assert.match(section.textContent ?? '', /studio.owner.empty@1/);
  assert.match(section.textContent ?? '', /studio.owner.tools@2.*版本不匹配/s);
  assert.doesNotMatch(state.document.body.textContent ?? '', /没有待处理/);
  const details = section.querySelector('details'); assert.ok(details);
  const contract = details.querySelector('details'); assert.ok(contract);
  assert.equal(section.querySelector('pre'), null);
  await act(async () => {
    details.open = true; contract.open = true;
    contract.dispatchEvent(new state.document.defaultView!.Event('toggle'));
  });
  const schema = contract.querySelector('pre')?.textContent; assert.ok(schema);
  assert.deepEqual(JSON.parse(schema), { contextSchema: definition.contextSchema, accepts: definition.accepts,
    features: definition.features, requirements: definition.requirements });
  assert.equal(snapshots, 1);
  await act(async () => {
    for (let count = 0; count < 10; count++) state.context.emitHostEvent('host.ui-directory.changed', { revision: 2 });
  });
  await act(async () => { state.context.emitHostEvent('host.ui-directory.changed', { revision: 1 }); });
  assert.equal(snapshots, 2, '合并并发通知，忽略已读取的修订');
  assert.equal(contract.open, true);
  assert.match(details.textContent ?? '', /注册诊断.*example.action.*active.*menu.*条件未满足.*condition_false/s);
  assert.match(section.textContent ?? '', /当前未挂载/);
  const { decodeUiDirectory } = await import('../plugins/marketplace/src/workbench/ui-directory.ts');
  for (const extra of [{ data: {} }, { when: [] }, { target: {} }, { context: {} }]) {
    assert.throws(() => decodeUiDirectory({ ...base, surfaces: { ...surfaces,
      contributions: [{ ...contribution, ...extra }] } }, null), /界面目录格式不兼容/);
    assert.throws(() => decodeUiDirectory({ ...base, surfaces: { ...surfaces,
      presentations: [{ ...presentation, ...extra }] } }, null), /界面目录格式不兼容/);
  }
  assert.throws(() => decodeUiDirectory({ ...base, surfaces: { ...surfaces, known: 'false' } }, null), /界面目录格式不兼容/);
});

test('托管资源操作失败时保留业务错误与对应日志', async (unit) => {
  const state = await fixture(unit, { call: async () => ({ logId: 'ui-directory-read', data: { snapshotVersion: 1, revision: 1,
    slots: { known: true, entries: [] }, points: { known: true, definitions: [], contributions: [] },
    ui: { known: true, catalog: { pages: [], workspaces: [], views: [] }, instances: [] } } }) });
  const { ResourcesOperation } = await import('../plugins/marketplace/src/workbench/studio/operations.tsx');
  await state.render(createElement(ResourcesOperation, { services: state.services, visible: true, onClose() {}, market: {
    cleanupResult: null, cleanupResources() {}, action: { pending: false, error: '引用检查失败', logId: 'cleanup-error-log' },
  } }));
  assert.match(state.document.body.textContent ?? '', /引用检查失败/);
  assert.match(state.document.body.textContent ?? '', /cleanup-error-log/);
  assert.equal(named(state.document, '检查资源引用').disabled, false);
});

async function drag(target: HTMLElement, type: 'dragenter' | 'dragover' | 'dragleave' | 'drop', files: readonly File[]) {
  const w = target.ownerDocument.defaultView; assert.ok(w);
  const transfer = { files, items: [], types: ['Files'], dropEffect: 'none' };
  const event = new w.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: transfer });
  await act(async () => { target.dispatchEvent(event); });
  return { event, transfer };
}

test('FileField 拖入单个 ZIP/TGZ 时显示稳定悬停反馈并完成一次选择', async (unit) => {
  const state = await fixture(unit);
  const { FileField } = await import('../plugins/marketplace/src/workbench/studio/operations/frame.tsx');
  const chosen: File[] = [];
  await state.render(createElement(FileField, { label: '选择归档', accept: '.zip,.tgz,.tar.gz',
    onFile(file) { if (file) chosen.push(file); } }));
  const field = state.document.querySelector<HTMLElement>('[data-file-field]'); assert.ok(field);
  const w = state.document.defaultView; assert.ok(w);
  const zip = new w.File(['包内容'], 'plugin.ZIP', { type: 'application/octet-stream' });
  await drag(field, 'dragenter', [zip]);
  assert.equal(field.dataset.dragging, 'true');
  assert.match(field.textContent ?? '', /松开以选择文件/);
  const icon = field.querySelector<HTMLElement>('button span'); assert.ok(icon);
  await drag(icon, 'dragenter', [zip]); await drag(icon, 'dragleave', [zip]);
  assert.equal(field.dataset.dragging, 'true');
  const hovering = await drag(field, 'dragover', [zip]);
  assert.equal(hovering.event.defaultPrevented, true); assert.equal(hovering.transfer.dropEffect, 'copy');
  const dropped = await drag(field, 'drop', [zip]);
  assert.equal(dropped.event.defaultPrevented, true); assert.deepEqual(chosen, [zip]);
  assert.equal(field.dataset.dragging, undefined);
  const tgz = new w.File(['包内容'], 'plugin.tgz');
  await drag(field, 'drop', [tgz]); assert.deepEqual(chosen, [zip, tgz]);
});

test('FileField 对拖入与点击选择共同校验单文件和 accept，禁用时不接收', async (unit) => {
  const state = await fixture(unit);
  const { FileField } = await import('../plugins/marketplace/src/workbench/studio/operations/frame.tsx');
  const chosen: File[] = [];
  const render = (disabled = false) => state.render(createElement(FileField, { label: '选择归档', accept: '.zip,.tgz,.tar.gz', disabled,
    onFile(file) { if (file) chosen.push(file); } }));
  await render();
  const field = state.document.querySelector<HTMLElement>('[data-file-field]'); assert.ok(field);
  const input = field.querySelector<HTMLInputElement>('input'); assert.ok(input);
  const w = state.document.defaultView; assert.ok(w);
  const zip = new w.File(['包内容'], 'plugin.zip'), text = new w.File(['文字'], 'notes.txt');
  await drag(field, 'drop', [zip, zip]);
  assert.match(field.textContent ?? '', /请一次选择一个文件/); assert.equal(chosen.length, 0);
  await drag(field, 'drop', [text]);
  assert.match(field.textContent ?? '', /请选择支持的文件/); assert.equal(chosen.length, 0);
  Object.defineProperty(input, 'files', { configurable: true, value: [text] });
  await act(async () => { input.dispatchEvent(new w.Event('change', { bubbles: true })); });
  assert.equal(chosen.length, 0);
  const archive = new w.File(['包内容'], 'plugin.tar.gz');
  await drag(field, 'drop', [archive]); assert.deepEqual(chosen, [archive]);
  assert.equal(field.querySelector('[role="alert"]'), null);
  await render(true);
  assert.equal(input.disabled, true); assert.equal(field.querySelector('button')?.disabled, true);
  await drag(field, 'dragenter', [zip]);
  const hovering = await drag(field, 'dragover', [zip]); assert.equal(hovering.transfer.dropEffect, 'none');
  assert.equal(field.dataset.dragging, undefined);
  await drag(field, 'drop', [zip]); assert.deepEqual(chosen, [archive]);
  Object.defineProperty(input, 'files', { configurable: true, value: [zip] });
  await act(async () => { input.dispatchEvent(new w.Event('change', { bubbles: true })); });
  assert.deepEqual(chosen, [archive]);
});

test('FileField 支持 MIME accept，目录入口只提示点击选择', async (unit) => {
  const state = await fixture(unit);
  const { FileField } = await import('../plugins/marketplace/src/workbench/studio/operations/frame.tsx');
  const selections: File[][] = [];
  const render = (directory = false) => state.render(createElement(FileField, { label: directory ? '选择清单文件夹' : '选择资源',
    accept: 'image/*,application/json', directory, onFile(_file, files) { selections.push([...files]); } }));
  await render();
  const field = state.document.querySelector<HTMLElement>('[data-file-field]'); assert.ok(field);
  const w = state.document.defaultView; assert.ok(w);
  const picture = new w.File(['资源'], 'asset.bin', { type: 'image/png' });
  const json = new w.File(['{}'], 'metadata.bin', { type: 'application/json' });
  await drag(field, 'drop', [picture]); await drag(field, 'drop', [json]);
  assert.deepEqual(selections, [[picture], [json]]);
  await render(true);
  assert.match(field.textContent ?? '', /点击选择整个文件夹/);
  assert.doesNotMatch(field.textContent ?? '', /拖入/);
  await drag(field, 'dragenter', [picture]);
  assert.equal(field.dataset.dragging, undefined);
  await drag(field, 'drop', [picture]); assert.equal(selections.length, 2);
  const input = field.querySelector<HTMLInputElement>('input'); assert.ok(input);
  assert.equal(input.multiple, true); assert.equal(input.hasAttribute('webkitdirectory'), true);
  Object.defineProperty(input, 'files', { configurable: true, value: [picture, json] });
  await act(async () => { input.dispatchEvent(new w.Event('change', { bubbles: true })); });
  assert.deepEqual(selections.at(-1), [picture, json]);
});
