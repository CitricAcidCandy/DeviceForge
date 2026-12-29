import { JobWaitFailure, readHostError } from '@deviceforge/plugin-sdk';
import type { MarketplaceEntry } from '../model/index.ts';
import type { PackageMediaType } from './api/index.ts';
import type { InstalledState } from './installed.ts';
import { installationRequiresRecovery, isReleaseEntry, marketInstallationSource, ownedInstallationComponents } from './installations.ts';
import { installBlock, installedPackage, newerVersion, pluginKind } from './presentation.ts';
import type { MarketplaceServices } from './services.ts';

function local(entry: MarketplaceEntry, state: InstalledState) {
  const releases = state.browser?.installations ?? [];
  if (isReleaseEntry(entry)) return releases.find(item => item.id === entry.id);
  const kind = pluginKind(entry);
  if (!kind) return undefined;
  return installedPackage(entry, kind === 'server' ? state.serverPackages : state.browser?.packages ?? []);
}

function unchanged(entry: MarketplaceEntry, previous: ReturnType<typeof local>, state: InstalledState) {
  const current = local(entry, state);
  if (!state.known || state.pending || state.browser?.pending || state.error || !previous || !current ||
      previous.version !== current.version) return false;
  if ('status' in current) return 'status' in previous && previous.revision === current.revision && !installationRequiresRecovery(current);
  return 'kind' in previous && previous.installed_at === current.installed_at &&
    !ownedInstallationComponents(state.browser?.installations ?? []).has(`${current.kind}:${current.id}`);
}

export async function installEntry(services: MarketplaceServices, entry: MarketplaceEntry, initial: InstalledState,
  signal: AbortSignal, mode: 'install-or-update' | 'update') {
  const blocked = installBlock(entry);
  if (blocked) throw new Error(blocked);
  const previous = local(entry, initial);
  if (previous && !newerVersion(entry.version, previous.version)) throw new Error('当前条目不是更高版本');
  // 队列只允许更新点击时的安装；下载或等待期间被移除的插件不能退回到新安装。
  function checkTarget() {
    signal.throwIfAborted();
    if (mode === 'install-or-update') return;
    if (entry.source !== services.marketplace.currentUrl()) throw new Error('市场来源已切换');
    if (!unchanged(entry, previous, services.installed.snapshot())) throw new Error('安装状态已变化，请重新核对');
  }
  checkTarget();
  if (isReleaseEntry(entry)) {
    const source = marketInstallationSource(entry);
    if (!previous) return services.installations.install(source, signal);
    if (!('status' in previous)) throw new Error('安装类型不匹配');
    return services.installations.update(entry.id, previous.revision, source, signal);
  }
  const kind = pluginKind(entry);
  if (!kind || !entry.resource_id) throw new Error('插件运行位置无效');
  const resource = await services.marketplace.download(entry.resource_id, signal, entry.source);
  const mediaType: PackageMediaType = /\.zip$/iu.test(resource.filename) ? 'application/zip' :
    /\.(tgz|tar\.gz)$/iu.test(resource.filename) ? 'application/gzip' :
      resource.mediaType === 'application/zip' || resource.mediaType === 'application/gzip' ? resource.mediaType :
        (() => { throw new Error('插件包必须是 ZIP 或 TGZ'); })();
  checkTarget();
  if (previous) return (await services.packages.update(kind, entry.id, resource.blob, mediaType, signal, entry.version)).data;
  return (await services.packages.upload(kind, resource.blob, mediaType, signal, { id: entry.id, version: entry.version })).data;
}

export class UpdateSummary {
  updated = 0;
  issues: string[] = [];
  stopped = '';
  remaining = 0;
}

export async function updateEntries(services: MarketplaceServices, entries: readonly MarketplaceEntry[], initial: InstalledState,
  signal: AbortSignal, progress: (label: string) => void) {
  const summary = new UpdateSummary();
  async function refresh() {
    await services.installed.refresh(signal);
    signal.throwIfAborted();
    const state = services.installed.snapshot();
    if (!state.known || state.pending || state.browser?.pending || state.error) throw new Error('安装目录未确认');
    return state;
  }
  await refresh();
  for (const [index, entry] of entries.entries()) {
    signal.throwIfAborted();
    if (entry.source !== services.marketplace.currentUrl()) { summary.stopped = '市场来源已切换，已停止更新'; break; }
    progress(`正在更新 ${index + 1}/${entries.length} · ${entry.name}`);
    let issue = '';
    try {
      const { declaration, resolvePlan } = await import('./dependencies/graph.ts');
      if (declaration(entry)) {
        const { graph } = await resolvePlan(services, entry, true, [], signal);
        if (graph.issues.length || graph.install_order.length)
          throw new Error(graph.issues.join('；') || '请打开详情确认新增依赖后更新');
      }
      const receipt = await installEntry(services, entry, initial, signal, 'update');
      if (receipt.id !== entry.id || receipt.version !== entry.version) {
        issue = '更新回执与目标不符';
        summary.stopped = '已停止更新，请刷新核对';
      }
    } catch (error) {
      signal.throwIfAborted();
      const host = readHostError(error);
      issue = host?.message || (error instanceof Error && error.message) || '更新未确认';
      if (host?.logId) issue += `（日志 ID：${host.logId}）`;
      if (error instanceof JobWaitFailure || (host && host.kind !== 'http'))
        summary.stopped = '后台操作结果未确认，已停止更新，请刷新核对';
    }
    signal.throwIfAborted();
    try {
      const current = local(entry, await refresh());
      if (!issue && current?.version !== entry.version) issue = `未读到目标版本 v${entry.version}`;
      if (current && 'status' in current && installationRequiresRecovery(current)) issue = '安装恢复受阻';
    } catch {
      signal.throwIfAborted();
      issue ||= '更新结果待确认';
      summary.stopped = '无法回读安装目录，已停止更新，请刷新核对';
    }
    if (issue) summary.issues.push(`${entry.name}：${issue}`);
    else summary.updated++;
    if (summary.stopped) break;
  }
  summary.remaining = entries.length - summary.updated - summary.issues.length;
  return summary;
}
