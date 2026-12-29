import type { MarketplaceEntry } from '../../model/index.ts';
import type { MarketplaceServices } from '../services.ts';
import { graphEndpoint, type DependencyGraph } from '../api/dependency-graph.ts';
import { dependencyTarget } from '../components/PluginDependencies/target.ts';
import { installBlock, newerVersion } from '../presentation.ts';
import { collectCatalog } from '../use-installed-metadata.ts';
import { installEntry } from '../install-entry.ts';

export function declaration(entry: MarketplaceEntry) {
  const value = entry.details.dependencies;
  return value && typeof value === 'object' && !Array.isArray(value) && 'format_version' in value
    ? value : null;
}

export interface DependencyPlan {
  graph: DependencyGraph;
  warning?: string;
  entries: MarketplaceEntry[];
}

export function candidates(root: MarketplaceEntry, items: readonly MarketplaceEntry[], source: string) {
  const byId = new Map<string, MarketplaceEntry>();
  for (const item of items) {
    if (root.id === item.id || item.source !== source || installBlock(item) || !dependencyTarget(item)) continue;
    const previous = byId.get(item.id);
    if (!previous || newerVersion(item.version, previous.version)) byId.set(item.id, item);
  }
  return byId;
}

// 目录可有数千个条目，预演只传本次可达的缺失插件；已安装节点完全由宿主负责。
export function reachable(graph: DependencyGraph, available: Map<string, MarketplaceEntry>) {
  const missing = graph.edges.filter(edge => edge.kind === 'plugin' && !edge.installed && edge.source !== 'manual');
  const installed = new Set(graph.edges.filter(edge => edge.kind === 'plugin' && edge.installed).map(edge => edge.id));
  const queue = missing.map(edge => edge.id);
  const result = new Map<string, MarketplaceEntry>();
  for (const id of queue) {
    const entry = available.get(id);
    if (!entry || result.has(id) || installed.has(id)) continue;
    result.set(id, entry);
    const manifest = declaration(entry);
    if (!manifest || !('plugins' in manifest) || !Array.isArray(manifest.plugins)) continue;
    for (const dep of manifest.plugins) {
      if (dep && typeof dep.id === 'string' && dep.source !== 'manual') queue.push(dep.id);
    }
  }
  return result;
}

export async function resolvePlan(services: MarketplaceServices, entry: MarketplaceEntry, preview: boolean,
  selected: string[], signal: AbortSignal, reverseOnly = false): Promise<DependencyPlan> {
  const target = dependencyTarget(entry);
  if (!target) throw new Error('依赖目标无效');
  const source = services.marketplace.currentUrl();
  if (preview && entry.source !== source) throw new Error('市场来源已切换，请重新打开插件详情');
  const query = async (items: Map<string, MarketplaceEntry>) => {
    const entries = preview ? [entry, ...items.values()] : [...items.values()];
    const result = await services.client.call(graphEndpoint, {
      target, preview, selected,
      candidates: entries.flatMap(item => {
        const identity = dependencyTarget(item);
        return identity ? [{ ...identity, version: item.version,
          dependencies: declaration(item) ?? { format_version: 1, dependencies: [] } }] : [];
      }),
    }, signal);
    signal.throwIfAborted();
    return result.data;
  };
  // 先只读本地，仅缺插件时读取未筛选的市场目录。市场不可用不妨碍查看本地关系。
  let graph = await query(new Map());
  const entries: MarketplaceEntry[] = [];
  if (!reverseOnly && graph.edges.some(edge => edge.kind === 'plugin' && !edge.installed && edge.source !== 'manual')) {
    try {
      const items = reachable(graph, candidates(entry, (await collectCatalog(services.marketplace, { kind: 'plugin' }, signal)).entries, source));
      graph = await query(items);
      for (const id of graph.install_order) {
        const item = items.get(id);
        if (!item || !graph.edges.some(edge => edge.kind === 'plugin' && edge.id === id && !edge.installed && edge.version === item.version))
          throw new Error(`依赖 ${id} 缺少对应的市场版本`);
        entries.push(item);
      }
    } catch (error) {
      signal.throwIfAborted();
      // 只有可选插件缺失时，目录离线也应允许按声明降级安装根插件。
      if (selected.length || graph.install_order.length || preview && graph.issues.length) throw error;
      return { graph, entries: [], warning: error instanceof Error ? error.message : '无法查询依赖市场' };
    }
  }
  return { graph, entries };
}

export function checkReceipt(entry: MarketplaceEntry, receipt: Awaited<ReturnType<typeof installEntry>>, dependency: boolean) {
  if (receipt.id !== entry.id || receipt.version !== entry.version) throw new Error('安装回执与目标不一致，请重新检测');
  if (!('status' in receipt)) {
    if (dependency) throw new Error('组件已安装，请在已安装目录中启用后重试');
    return;
  }
  if (receipt.status === 'configuration_required') throw new Error(`${entry.name} 已安装，需前往配置`);
  if (receipt.status === 'dependencies_required') throw new Error(`${entry.name} 已安装，但依赖未就绪，请在依赖管理中重新检测`);
  if (receipt.status === 'recovery_blocked') throw new Error(receipt.failure?.reason || '安装恢复受阻，请检查插件状态');
  if (dependency && (!receipt.enabled || receipt.status !== 'enabled')) throw new Error('插件未启用，请启用后重试');
}

export async function installPlan(services: MarketplaceServices, plan: DependencyPlan, signal: AbortSignal) {
  if (plan.graph.issues.length) throw new Error(plan.graph.issues.join('；'));
  for (const entry of plan.entries) {
    signal.throwIfAborted();
    const state = services.installed.snapshot();
    if (entry.source !== services.marketplace.currentUrl()) throw new Error('市场来源已变化，请重新检测');
    if (!state.known || state.pending || state.error || state.browser?.pending ||
      [...state.serverPackages, ...state.browser?.installations ?? [], ...state.browser?.packages ?? []].some(item => item.id === entry.id))
      throw new Error(`安装目录已变化，请重新检测 ${entry.id}`);
    try {
      const receipt = await installEntry(services, entry, state, signal, 'install-or-update');
      await services.installed.refresh(signal);
      checkReceipt(entry, receipt, true);
    } catch (error) {
      signal.throwIfAborted();
      throw new Error(`${entry.name} 未就绪：${error instanceof Error ? error.message : '请检查安装状态'}`, { cause: error });
    }
  }
}
