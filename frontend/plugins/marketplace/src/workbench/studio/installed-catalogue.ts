import type { MarketplaceEntry } from '../../model/index.ts';
import type { PackageInfo } from '../api/index.ts';
import type { InstallationBrowserStatus } from '../browser-state.ts';
import { installationRequiresRecovery, isLegacyCleanupWarning, isReleaseEntry, type InstallationClientState, type PluginInstallation } from '../installations.ts';
import { newerVersion, pluginKind } from '../presentation.ts';

export interface StudioRowState {
  readonly enabled: boolean | undefined;
  readonly label: string;
  readonly attention: boolean;
  readonly update: boolean;
}

export interface StudioStateInput {
  readonly entry: MarketplaceEntry;
  readonly installed?: Pick<PackageInfo, 'version'> | undefined;
  readonly installation?: PluginInstallation | undefined;
  readonly clientState?: InstallationClientState | undefined;
  readonly browserStatus?: InstallationBrowserStatus | undefined;
  readonly bundledEnabled?: boolean | undefined;
  readonly cleanupWarning?: boolean | undefined;
}

/** 启用偏好和本客户端状态分别保留，未知状态不能冒充已停用。 */
export function describeStudioState({ entry, installed, installation, clientState, browserStatus, bundledEnabled, cleanupWarning }: StudioStateInput): StudioRowState {
  const enabled = installation?.enabled ?? bundledEnabled;
  const recovery = installationRequiresRecovery(installation);
  const cleanup = !!cleanupWarning || isLegacyCleanupWarning(installation);
  const label = recovery ? '恢复受阻'
    : installation?.status === 'configuration_required' ? '需要配置'
      : installation?.status === 'dependencies_required' ? '依赖未就绪'
        : clientState?.phase === 'failed' || browserStatus?.phase === 'failed' ? '客户端失败'
          : browserStatus?.phase === 'missing' ? '客户端未启用'
            : browserStatus?.phase === 'unknown' ? '客户端待确认'
              : browserStatus?.phase === 'loading' ? '客户端启动中'
                : cleanup ? '组件操作告警'
                  : enabled === undefined ? installed ? '已安装' : '' : enabled ? '已启用' : '已停用';
  const attention = recovery || installation?.status === 'configuration_required' || installation?.status === 'dependencies_required'
    || clientState?.phase === 'failed' || browserStatus?.phase === 'failed' || browserStatus?.phase === 'missing' || browserStatus?.phase === 'unknown'
    || cleanup;
  return { enabled, label, attention, update: !!installed && newerVersion(entry.version, installed.version) };
}

export type InstalledStatusFilter = 'all' | 'enabled' | 'disabled' | 'updates' | 'attention';
export type InstalledSort = 'directory' | 'name';
export interface InstalledCatalogueEntry {
  readonly entry: MarketplaceEntry;
  readonly installed: Pick<PackageInfo, 'version'>;
  readonly removable: boolean;
  readonly removeDisabled: boolean;
}
export interface InstalledCatalogueSelection {
  readonly criteria: string;
  readonly known: readonly string[];
  readonly selected: readonly string[];
}
export const installedPageSize = 12;

export function installedIdentity(entry: MarketplaceEntry) {
  return `${isReleaseEntry(entry) ? 'release' : entry.details['bundled'] === true ? 'bundled' : pluginKind(entry) ?? entry.kind}:${entry.id}`;
}

export function matchesInstalled(entry: MarketplaceEntry, state: StudioRowState, search: string, status: InstalledStatusFilter) {
  const query = search.trim().toLocaleLowerCase();
  if (query && ![entry.name, entry.id, entry.summary, entry.description, ...entry.keywords].some((text) => text.toLocaleLowerCase().includes(query))) return false;
  return status === 'all' || status === 'enabled' && state.enabled === true || status === 'disabled' && state.enabled === false
    || status === 'updates' && state.update || status === 'attention' && state.attention;
}

/** 显式筛选时重算；状态刷新保留已有成员和顺序，避免刚操作的行消失。 */
export function reconcileInstalledCatalogue(previous: InstalledCatalogueSelection | null, entries: readonly InstalledCatalogueEntry[], options: {
  readonly criteria: string;
  readonly search: string;
  readonly status: InstalledStatusFilter;
  readonly sort: InstalledSort;
  stateFor(item: InstalledCatalogueEntry): StudioRowState;
}): InstalledCatalogueSelection {
  const known = entries.map((item) => installedIdentity(item.entry));
  const fresh = entries.filter((item) => matchesInstalled(item.entry, options.stateFor(item), options.search, options.status));
  if (!previous || previous.criteria !== options.criteria) {
    if (options.sort === 'name') fresh.sort((left, right) => left.entry.name.localeCompare(right.entry.name, 'zh-CN', { numeric: true, sensitivity: 'base' }));
    return { criteria: options.criteria, known, selected: fresh.map((item) => installedIdentity(item.entry)) };
  }
  const existing = new Set(known), old = new Set(previous.known);
  const selected = [...previous.selected.filter((key) => existing.has(key)), ...fresh.map((item) => installedIdentity(item.entry)).filter((key) => !old.has(key))];
  if (known.length === previous.known.length && known.every((key, index) => key === previous.known[index])
    && selected.length === previous.selected.length && selected.every((key, index) => key === previous.selected[index])) return previous;
  return { criteria: options.criteria, known, selected };
}
