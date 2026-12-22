import type { MarketplaceEntry } from '../../model/index.ts';
import type { PackageInfo } from '../api/index.ts';
import type { InstallationBrowserStatus } from '../browser-state.ts';
import { installationRequiresRecovery, isLegacyCleanupWarning, isReleaseEntry, type InstallationClientState, type PluginInstallation } from '../installations.ts';
import { categoryLabels, kindLabels, newerVersion, pluginKind } from '../presentation.ts';

export interface StudioRowState {
  readonly enabled: boolean | undefined;
  readonly label: string;
  readonly attention: boolean;
  readonly update: boolean;
  readonly requirement?: 'dependencies' | 'configuration';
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
  const bundledError = entry.details['bundled'] === true && !!entry.details['bundled_error'];
  const requirement = installation?.status === 'dependencies_required' ? 'dependencies'
    : installation?.status === 'configuration_required' ? 'configuration' : undefined;
  const label = recovery ? '恢复受阻'
    : requirement === 'configuration' ? '需要配置'
      : requirement === 'dependencies' ? '依赖未就绪'
        : bundledError ? '加载异常'
        : clientState?.phase === 'failed' || browserStatus?.phase === 'failed' ? '客户端失败'
          : browserStatus?.phase === 'missing' ? '客户端未启用'
            : browserStatus?.phase === 'unknown' ? '客户端待确认'
              : browserStatus?.phase === 'loading' ? '客户端启动中'
                : cleanup ? '组件操作告警'
                  : enabled === undefined ? installed ? '已安装' : '' : enabled ? '已启用' : '已停用';
  const attention = recovery || bundledError || !!requirement
    || clientState?.phase === 'failed' || browserStatus?.phase === 'failed' || browserStatus?.phase === 'missing' || browserStatus?.phase === 'unknown'
    || cleanup;
  return { enabled, label, attention, ...(requirement ? { requirement } : {}), update: !!installed && newerVersion(entry.version, installed.version) };
}

export type InstalledStatusFilter = 'all' | 'enabled' | 'disabled' | 'configuration' | 'attention';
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

export function componentLabel(entry: MarketplaceEntry) {
  if (entry.details['bundled'] === true) return '官方随附';
  if (isReleaseEntry(entry)) return '完整发布';
  const kind = pluginKind(entry);
  return kind === 'browser' ? '浏览器插件' : kind === 'server' ? '服务器插件' : kindLabels[entry.kind];
}

export function catalogueCategories(entry: MarketplaceEntry) {
  return entry.categories.length ? entry.categories.map(value => categoryLabels[value] ?? value) : ['未分类'];
}

export function matchesStatus(state: StudioRowState, status: InstalledStatusFilter) {
  return status === 'all' || status === state.requirement || status === 'attention' && state.attention
    || status === 'enabled' && state.enabled === true || status === 'disabled' && state.enabled === false;
}

export function matchesInstalled({ entry, installed }: InstalledCatalogueEntry, search: string, category: string) {
  const categories = catalogueCategories(entry);
  const component = componentLabel(entry);
  if (category && !categories.includes(category) && category !== component) return false;
  if (!search.trim()) return true;
  const fields = [entry.name, entry.id, entry.summary, entry.description, entry.author, entry.sourceName, installed.version, entry.version,
    component, ...categories, ...entry.categories, ...entry.keywords].map(value => value?.toLocaleLowerCase() ?? '');
  const query = search.trim().toLocaleLowerCase();
  // 名称中的数字属于名称，避免“资源 48”误命中另一个插件的 ID 或描述。
  if (/\s+\d+$/u.test(query)) return fields.some(value => value.includes(query));
  return query.split(/\s+/u).every(term => fields.some(value => value.includes(term)));
}

/** 显式筛选时重算；状态刷新保留已有成员和顺序，避免刚操作的行消失。 */
export function reconcileInstalledCatalogue(previous: InstalledCatalogueSelection | null, entries: readonly InstalledCatalogueEntry[], options: {
  readonly criteria: string;
  readonly matches: ReadonlySet<string>;
  readonly sort: InstalledSort;
  readonly keepEnabledRows: boolean;
}): InstalledCatalogueSelection {
  const known = entries.map((item) => installedIdentity(item.entry));
  const fresh = entries.filter((item) => options.matches.has(installedIdentity(item.entry)));
  if (!previous || previous.criteria !== options.criteria) {
    if (options.sort === 'name') fresh.sort((left, right) => left.entry.name.localeCompare(right.entry.name, 'zh-CN', { numeric: true, sensitivity: 'base' }));
    return { criteria: options.criteria, known, selected: fresh.map((item) => installedIdentity(item.entry)) };
  }
  const existing = new Set(known), old = new Set(previous.selected);
  const selected = [...previous.selected.filter((key) => existing.has(key) && (options.keepEnabledRows || options.matches.has(key))),
    ...fresh.map((item) => installedIdentity(item.entry)).filter((key) => !old.has(key))];
  if (known.length === previous.known.length && known.every((key, index) => key === previous.known[index])
    && selected.length === previous.selected.length && selected.every((key, index) => key === previous.selected[index])) return previous;
  return { criteria: options.criteria, known, selected };
}
