import { WorkbenchSearch } from '@deviceforge/business-kit/react';
import { useLayoutEffect, useRef, useState, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import { WorkbenchHeading } from '@deviceforge/business-kit/react';
import { Store, AlertCircle, ArrowLeft, ArrowRight, CloudUpload, FolderInput, PackageCheck, PackageOpen, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react';
import type { MarketplaceEntry, MarketplaceKind, MarketplaceQuery } from '../../model/index.ts';
import { marketplaceCategories } from '../../model/index.ts';
import type { useMarketplace } from '../use-marketplace.ts';
import { categoryLabels, installBlock, mcpLabels, restartLabels } from '../presentation.ts';
import { installationRequiresRecovery, isReleaseEntry } from '../installations.ts';
import { StudioEntrance } from './opening.tsx';
import { Directory, type DirectoryActions } from './directory.tsx';
import { studioTheme } from './theme.ts';
import { StudioCoverTransition } from './cover-transition.tsx';
import { studioContentWidth, studioScrollContent, studioScrollViewport } from './scroll.ts';
import {
  catalogueCategories, componentLabel, describeStudioState, installedIdentity, installedPageSize, matchesInstalled, matchesStatus,
  reconcileInstalledCatalogue, type InstalledCatalogueSelection, type InstalledSort, type InstalledStatusFilter, type StudioStateInput,
} from './installed-catalogue.ts';

export interface MarketplaceStudioProps extends DirectoryActions {
  market: ReturnType<typeof useMarketplace>;
  visible?: boolean;
  tab: string;
  onTabChange(value: string): void;
  onPatch(query: Partial<MarketplaceQuery>): void;
  onClear(key: keyof MarketplaceQuery): void;
  onImport(): void;
  onUpload(): void;
  onResources(): void;
  onSharedConfigs?(): void;
  inspection?: ReactNode;
}
const kinds: readonly { value: MarketplaceKind | undefined; label: string }[] = [
  { value: undefined, label: '全部条目' }, { value: 'plugin', label: '插件' }, { value: 'tool', label: '工具' }, { value: 'config', label: '配置' }, { value: 'distribution', label: '分发包' },
];

const statusOptions: readonly [InstalledStatusFilter, string][] = [
  ['all', '全部状态'], ['enabled', '已启用'], ['disabled', '已停用'], ['configuration', '需要配置'], ['attention', '待处理'],
];

function CatalogueSelect({ label, value, onChange, options, allLabel }: {
  label: string; value: string; onChange(value: string): void;
  options: readonly (readonly [string, string])[]; allLabel?: string;
}) {
  const { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } = hostUi();
  const all = options.reduce((key, [option]) => option === key ? key + '_' : key, '__all__');
  return <Select value={value || all} onValueChange={(next) => onChange(next === all ? '' : next)}>
    <SelectTrigger aria-label={label} className="h-8 min-w-22 rounded-md border-transparent bg-transparent hover:bg-studio-action-soft px-2 text-[13px] shadow-none"><SelectValue /></SelectTrigger>
    <SelectContent position="popper" align="start">
      {allLabel && <SelectItem value={all}>{allLabel}</SelectItem>}
      {value && !options.some(([key]) => key === value) && <SelectItem value={value}>{value}</SelectItem>}
      {options.map(([option, text]) => <SelectItem key={option} value={option}>{text}</SelectItem>)}
    </SelectContent>
  </Select>;
}

export function MarketplaceStudio({ market, visible = true, tab, onTabChange, onPatch, onClear, onImport, onUpload, onResources, onSharedConfigs, inspection, onOpen, onDependencies, onConfigure }: MarketplaceStudioProps) {
  const { Alert, AlertDescription, Button, Tabs, TabsList, TabsTrigger, TabsContent } = hostUi();
  const discover = tab === 'discover';
  const [moreFilters, setMoreFilters] = useState(false);
  const search = market.query.q ?? '';
  const kind = discover ? market.query.kind : 'plugin';
  const pluginScope = !kind || kind === 'plugin';
  const [updates, setUpdates] = useState(false);
  const [dependencies, setDependencies] = useState(false);
  const [installedCategory, setInstalledCategory] = useState('');
  const [installedStatus, setInstalledStatus] = useState<InstalledStatusFilter>('all');
  const [installedSort, setInstalledSort] = useState<InstalledSort>('directory');
  const [installedRevision, setInstalledRevision] = useState(0);
  const [selection, setSelection] = useState<InstalledCatalogueSelection | null>(null);
  const [cursor, setCursor] = useState({ criteria: '', page: 0 });
  const viewport = useRef<HTMLDivElement>(null);
  const categories = market.query.kind ? marketplaceCategories[market.query.kind] : [...new Set(Object.values(marketplaceCategories).flat())];
  const filtered = discover ? Object.entries(market.query).some(([key, value]) => !['kind', 'limit', 'offset'].includes(key) && value !== undefined && value !== '')
    : !!search.trim() || installedStatus !== 'all' || updates || dependencies || !!installedCategory;
  const selectKind = (value: MarketplaceKind | undefined) => {
    if (value === kind) return;
    if (!discover) onTabChange('discover');
    const next = { ...market.query, offset: 0 };
    delete next.kind; delete next.category;
    delete next.project; delete next.scope; delete next.function_category;
    if (value) next.kind = value;
    market.setQuery(next);
  };
  const advancedSet = (key: keyof MarketplaceQuery, value: string) => {
    const next = { ...market.query, offset: 0 };
    delete next[key];
    if (value) Object.assign(next, { [key]: key === 'supports_agent' ? value === 'true' : value });
    market.setQuery(next);
  };
  const advancedOptions: readonly { key: keyof MarketplaceQuery; label: string; options: readonly (readonly [string, string])[] }[] = [
    { key: 'platform', label: '平台', options: [['windows', 'Windows'], ['linux', 'Linux'], ['macos', 'macOS'], ['android', 'Android'], ['ios', 'iOS']] },
    { key: 'architecture', label: '架构', options: ['x64', 'arm64', 'x86', 'arm'].map((value) => [value, value]) },
    { key: 'applies_to', label: '适用对象', options: [['deviceforge', 'DeviceForge'], ['universal', '通用']] },
    { key: 'supports_mcp', label: 'MCP', options: Object.entries(mcpLabels) },
    { key: 'supports_agent', label: 'Agent', options: [['true', '支持调用'], ['false', '不支持']] },
    { key: 'restart_policy', label: '应用方式', options: Object.entries(restartLabels) },
  ];
  const installations = new Map(market.installations.map((item) => [item.id, item]));
  const clients = new Map(market.installationClients.map((item) => [`${item.id}:${item.revision}`, item]));
  const cleanup = new Set(market.cleanupWarnings);
  const criteria = JSON.stringify([search, installedStatus, installedSort, installedCategory, updates, dependencies, installedRevision]);
  const stateFor = ({ entry, installed }: Pick<StudioStateInput, 'entry' | 'installed'>) => {
    const installation = isReleaseEntry(entry) ? installations.get(entry.id) : undefined;
    const state = describeStudioState({ entry, installed, installation,
      clientState: installation ? clients.get(`${installation.id}:${installation.revision}`) : undefined,
      browserStatus: installation ? market.installationBrowserStatus(installation) : undefined,
      bundledEnabled: entry.details['bundled'] === true ? market.bundledEnabled(entry.id) : undefined,
      cleanupWarning: entry.details['plugin_kind'] === 'server' && cleanup.has(entry.id),
    });
    const operation = market.enabledOperations.get(installedIdentity(entry));
    if (operation?.phase === 'pending') return { ...state, enabled: operation.previous, label: '启停确认中' };
    const managed = entry.details['bundled'] === true || !!installation || !!operation;
    return managed && !market.enabledKnown || operation?.phase === 'unknown' ? { ...state, enabled: undefined, attention: true, label: '未确认' } : state;
  };
  const installedCategories = new Set<string>();
  const components = new Set<string>();
  const matches = new Set<string>();
  const targets = new Map<string, MarketplaceEntry>();
  // 发现页的项目、平台等筛选由市场执行，不能把未命中的其他版本带入批量操作。
  const resourceKey = (entry: MarketplaceEntry) => JSON.stringify([installedIdentity(entry), entry.source, entry.version, entry.resource_id]);
  const matching = discover && filtered ? new Set(market.matchingResources.map(resourceKey)) : null;
  let updateCount = 0, dependencyCount = 0;
  const category = discover ? market.query.function_category ?? categoryLabels[market.query.category ?? ''] ?? '' : installedCategory;
  const classification = pluginScope && market.classificationOptions;
  const dimensions = [
    ['project', '归属项目', '全部项目', 'projects'],
    ['scope', '使用范围', '全部范围', 'scopes'],
    ['function_category', '功能分类', '全部分类', 'categories'],
  ] as const;
  for (const item of market.installedEntries) {
    for (const category of catalogueCategories(item.entry)) installedCategories.add(category);
    components.add(componentLabel(item.entry));
    const state = stateFor(item);
    if (!matchesInstalled(item, search, category) || !discover && !matchesStatus(state, installedStatus)) continue;
    const needsDependencies = state.requirement === 'dependencies';
    if (state.update && (discover || !dependencies || needsDependencies)) {
      updateCount++;
      const { entry } = item, key = installedIdentity(entry);
      if (item.removable && !installBlock(entry) && !market.enabledOperations.has(key) &&
          !(isReleaseEntry(entry) && installationRequiresRecovery(installations.get(entry.id))) &&
          (!matching || matching.has(resourceKey(entry)))) targets.set(key, entry);
    }
    if (needsDependencies && (discover || !updates || state.update)) dependencyCount++;
    if ((!updates || state.update) && (!dependencies || needsDependencies)) matches.add(installedIdentity(item.entry));
  }
  const categoryOptions = new Set([...installedCategories, ...components]);
  if (installedCategory) categoryOptions.add(installedCategory);
  const reconciled = reconcileInstalledCatalogue(selection, market.installedEntries, {
    criteria, matches, sort: installedSort, keepEnabledRows: !updates && !dependencies && (installedStatus === 'enabled' || installedStatus === 'disabled'),
  });
  if (reconciled !== selection) setSelection(reconciled);
  const installedByKey = new Map(market.installedEntries.map((item) => [installedIdentity(item.entry), item]));
  const installedEntries = reconciled.selected.flatMap((key) => { const item = installedByKey.get(key); return item ? [item] : []; });
  const lastInstalledPage = Math.max(0, Math.ceil(installedEntries.length / installedPageSize) - 1);
  const installedPage = cursor.criteria === criteria ? Math.min(cursor.page, lastInstalledPage) : 0;
  if (cursor.criteria !== criteria || cursor.page !== installedPage) setCursor({ criteria, page: installedPage });
  const pageEntries = installedEntries.slice(installedPage * installedPageSize, (installedPage + 1) * installedPageSize);
  const count = discover ? market.catalog.total : installedEntries.length;
  const limit = Math.max(1, market.catalog.limit);
  const waiting = discover ? market.loading : !market.directoryKnown && market.directoryPending;
  const refresh = () => { setInstalledRevision((value) => value + 1); market.refresh(); };
  const clearStatus = () => { setUpdates(false); setDependencies(false); setInstalledStatus('all'); };
  const resetInstalled = () => { clearStatus(); setInstalledCategory(''); onClear('q'); };
  const resetDiscover = () => market.setQuery({ limit: 24, ...(kind ? { kind } : {}) });
  const openInstalled = () => {
    if (!discover) return;
    clearStatus(); setInstalledCategory(category); onTabChange('installed');
    if (market.query.kind !== 'plugin') market.setQuery({ kind: 'plugin', limit: 24, ...(search ? { q: search } : {}) });
  };
  const quickFilters = [
    { label: '可更新', active: !discover && updates, amount: market.installedMetadataLoading ? '…' : market.installedMetadataError ? '—' : updateCount, set: setUpdates },
    { label: '缺少必要依赖', active: !discover && dependencies, amount: dependencyCount, set: setDependencies },
  ];
  const placeholder = !kind || kind === 'plugin' ? '搜索名称、ID 或关键词' : `搜索${kinds.find(item => item.value === kind)?.label}…`;
  // 旧版宿主仍可用原生导航和 SDK 的 TabsTrigger。
  const ui: ReturnType<typeof hostUi> & {
    StudioTab?: ComponentType<ComponentProps<'button'>>;
    StudioTabsTrigger?: ComponentType<ComponentProps<typeof TabsTrigger> & { count?: number }>;
  } = hostUi();
  const KindTab = ui.StudioTab ?? 'button';
  const ScopeTab = ui.StudioTabsTrigger ?? TabsTrigger;
  useLayoutEffect(() => { if (viewport.current) viewport.current.scrollTop = 0; }, [discover, criteria, installedPage, market.catalog.offset, market.showInstalled]);
  return <StudioCoverTransition active={visible} inspecting={Boolean(inspection)}><div className={`${studioTheme} @container/studio flex min-h-0 min-w-0 flex-1 flex-col`} data-marketplace-studio>
    <Tabs value={tab} onValueChange={value => value === 'installed' ? openInstalled() : onTabChange('discover')} data-marketplace-directory hidden={Boolean(inspection)} aria-hidden={Boolean(inspection)} inert={Boolean(inspection)} className={`${inspection ? 'hidden' : 'flex'} min-h-0 min-w-0 flex-1 flex-col gap-0 pt-4 pb-3`}>
      <div data-marketplace-controls className={`${studioContentWidth} max-h-[52%] shrink-0 overflow-y-auto`}>
        <WorkbenchHeading icon={Store} title="资源市场" className="pb-3" actions={<>
          <Button type="button" variant="ghost" size="icon-sm" onClick={refresh} disabled={!!market.batchLabel || (discover ? market.loading : market.directoryPending)} aria-label="刷新资源市场"><RefreshCw className="size-4" /></Button>
          {onSharedConfigs && <Button type="button" variant="ghost" size="sm" disabled={market.action.pending} onClick={onSharedConfigs}>管理配置</Button>}
          <Button type="button" variant="ghost" size="sm" disabled={market.action.pending} onClick={onResources}>托管资源</Button>
          <Button type="button" variant="ghost" aria-label="本地导入" disabled={!!market.batchLabel} onClick={onImport}><FolderInput />导入</Button>
          <Button type="button" aria-label="上传发布" disabled={!!market.batchLabel} onClick={onUpload}><CloudUpload />上传发布</Button>
        </>} />
        <div className="flex min-w-0 flex-wrap items-center gap-3 border-b pb-3">
          <nav aria-label="市场导航" className="flex flex-wrap items-center gap-2 pr-2 @max-[400px]/studio:gap-1">
            {kinds.map(item => <KindTab type="button" key={item.label} aria-label={item.label} aria-pressed={kind === item.value} data-current={kind === item.value}
              className="w-[2.65em] last:w-[3.9em]" onClick={() => selectKind(item.value)}>{item.value ? item.label : '全部'}</KindTab>)}
          </nav>
          <WorkbenchSearch className="ml-auto min-w-40 max-w-md flex-1 @max-[680px]/studio:max-w-none @max-[680px]/studio:basis-full"
            aria-label="搜索市场" value={search} onChange={(event) => onPatch({ q: event.target.value })}
            placeholder={placeholder} onClear={() => onClear('q')} />
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 py-3">
          {pluginScope && <nav aria-label="市场工作区" className="flex">
            <TabsList className="mb-0 h-8 flex-nowrap gap-0 border-0 @max-[640px]:min-h-8 @max-[640px]:gap-0">
              <ScopeTab value="discover" aria-label="发现资源" data-current={discover} className="w-[74px]">发现</ScopeTab>
              <ScopeTab value="installed" data-current={!discover} className="min-w-[101px]" {...(ui.StudioTabsTrigger ? { count: market.installedEntries.length } : {})}>
                已安装{!ui.StudioTabsTrigger && ' ' + market.installedEntries.length}
              </ScopeTab>
            </TabsList>
          </nav>}
          {discover && classification && dimensions.map(([key, label, allLabel, group]) =>
            <CatalogueSelect key={key} label={label} allLabel={allLabel} value={market.query[key] ?? ''}
              options={classification[group].map(name => [name, name])} onChange={value => advancedSet(key, value)} />)}
          {discover ? (!classification || !kind) && categories.length > 0 && <CatalogueSelect label="用途分类" value={market.query.category ?? ''} allLabel={classification ? '全部类型' : '全部分类'} options={categories.map(value => [value, categoryLabels[value] ?? value])} onChange={value => value ? onPatch({ category: value }) : onClear('category')} />
            : <CatalogueSelect label="已安装分类" value={installedCategory} allLabel="全部分类" options={[...categoryOptions].map(value => [value, value])} onChange={setInstalledCategory} />}
          {pluginScope && <div className="flex flex-wrap items-center gap-2 @min-[960px]/studio:ml-auto @min-[960px]/studio:border-l @min-[960px]/studio:pl-3" role="group" aria-label="筛选已安装插件">
            {discover && <Button variant="ghost" size="sm" type="button" aria-pressed={market.showInstalled} onClick={market.toggleInstalledVisibility}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-studio-action-soft px-3 text-[13px] font-medium text-studio-black hover:bg-studio-selected aria-pressed:bg-studio-black aria-pressed:text-studio-white">
              显示已安装{market.showInstalled && <X aria-hidden className="size-3.5" />}
            </Button>}
            {quickFilters.map(({ label, active, amount, set }) => <Button variant="ghost" size="sm" type="button" key={label} aria-pressed={active}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-studio-action-soft px-3 text-[13px] font-medium text-studio-black hover:bg-studio-selected aria-pressed:bg-studio-black aria-pressed:text-studio-white"
              onClick={() => { openInstalled(); set(!active); }}>
              {label} <span className="font-mono text-xs tabular-nums">{market.directoryKnown ? amount : '—'}</span>{active && <X aria-hidden className="size-3.5" />}
            </Button>)}
            {targets.size > 0 && <Button type="button" size="sm" className="h-8 gap-1.5 bg-studio-black text-studio-white enabled:hover:bg-studio-black/90"
              disabled={!market.batchReady || (discover && (market.loading || !!market.error))}
              title={`更新当前筛选范围内所有分页的 ${targets.size} 个插件`} onClick={() => market.updateAll([...targets.values()])}>
              <PackageOpen aria-hidden className="size-4" />一键更新 <span className="font-mono text-xs tabular-nums">{targets.size}</span>
            </Button>}
            {!discover && <CatalogueSelect label="已安装状态" value={installedStatus} options={statusOptions} onChange={value => {
              const option = statusOptions.find(([key]) => key === value);
              if (option) setInstalledStatus(option[0]);
            }} />}
          </div>}
          {filtered && <Button type="button" variant="ghost" size="sm" onClick={discover ? resetDiscover : resetInstalled}>清空筛选</Button>}
          {discover ? <Button type="button" variant="ghost" size="sm" aria-label="兼容性与能力筛选" aria-expanded={moreFilters} onClick={() => setMoreFilters(value => !value)}><SlidersHorizontal className="size-4" />高级筛选</Button>
            : <CatalogueSelect label="已安装排序" value={installedSort} options={[[ 'directory', '目录顺序' ], [ 'name', '名称排序' ]]} onChange={value => { if (value === 'directory' || value === 'name') setInstalledSort(value); }} />}
        </div>
        {discover && moreFilters && <div className="mb-4 grid shrink-0 grid-cols-3 gap-4 rounded-xl bg-studio-action-soft p-4 @max-[640px]/studio:grid-cols-2 @max-[440px]/studio:grid-cols-1">
          {advancedOptions.map((item) => <div key={item.key} className="min-w-0 space-y-1.5 text-[12px] text-muted-foreground"><p>{item.label}</p><CatalogueSelect label={item.label} value={String(market.query[item.key] ?? '')} allLabel="不限" onChange={(value) => advancedSet(item.key, value)} options={item.options} /></div>)}
        </div>}
        {discover && market.error && <Alert className="mb-4"><AlertCircle /><AlertDescription className="flex w-full flex-wrap items-center justify-between gap-3"><span>{market.error}</span><Button type="button" variant="outline" size="sm" onClick={refresh}>重试</Button></AlertDescription></Alert>}
        {!market.directoryPending && (Boolean(market.packageError) || !market.directoryKnown) && <Alert data-marketplace-directory-alert className="mb-4"><AlertCircle /><AlertDescription className="flex w-full flex-wrap items-center justify-between gap-3"><span>{market.packageError ? '安装目录读取失败，请刷新后重试。' : '安装目录尚未确认，请刷新。'}</span><Button type="button" variant="outline" size="sm" disabled={market.directoryPending} onClick={refresh}>刷新</Button></AlertDescription></Alert>}
        {pluginScope && market.installedMetadataError && <p role="status" className="mb-3 text-[12px] text-muted-foreground">市场版本和分类暂不可用，仍可管理本地插件。</p>}
      </div>
      <TabsContent value={tab} forceMount asChild><main className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">
        {!waiting && (discover ? market.catalog.entries.length : pageEntries.length) > 0 ? <Directory viewport={viewport} market={market} discover={discover} installedPage={pageEntries} stateFor={stateFor} onOpen={onOpen} onDependencies={onDependencies} onConfigure={onConfigure} /> : <StudioEntrance pending={waiting} active={visible && !inspection}>
          <div ref={viewport} data-marketplace-scroll className={studioScrollViewport}>
            <div className={`@container/catalogue ${studioScrollContent} pb-4`}>
            {waiting && <div role="status" aria-label="正在加载市场资源" className="space-y-2">
              {[1, 2, 3, 4].map(i => <div key={i} aria-hidden className="h-20 motion-safe:animate-pulse rounded-lg bg-studio-action-soft motion-reduce:animate-none" />)}
            </div>}
            {discover && !market.loading && !market.error && market.catalog.entries.length === 0 && <div className="grid min-h-56 content-center justify-items-center gap-3 text-center">
              {market.hiddenInstalled ? <><PackageCheck className="mb-1 size-7 stroke-1 text-faint" />
                <p className="text-[13px] text-muted-foreground">{filtered ? '匹配的插件均已安装，暂无更新' : '插件均已安装，暂无更新'}</p>
                <Button type="button" variant="outline" size="sm" onClick={market.toggleInstalledVisibility}>查看全部匹配项</Button></>
                : <><Search className="mb-1 size-7 stroke-1 text-faint" /><p className="text-[13px] text-muted-foreground">{filtered ? '没有找到匹配资源' : '市场还没有资源'}</p><Button type="button" variant="outline" size="sm" onClick={filtered ? resetDiscover : onImport}>{filtered ? '清空筛选' : '本地导入'}</Button></>}
            </div>}
            {!discover && market.directoryKnown && !market.installedEntries.length && <div className="grid min-h-56 content-center justify-items-center gap-3"><PackageCheck className="size-7 stroke-1 text-faint" /><p className="text-[13px] text-muted-foreground">还没有安装插件</p><Button type="button" variant="outline" size="sm" onClick={() => onTabChange('discover')}>发现资源</Button></div>}
            {!discover && market.installedEntries.length > 0 && !installedEntries.length && <div className="grid min-h-56 content-center justify-items-center gap-3"><Search className="size-7 stroke-1 text-faint" /><p className="text-[13px] text-muted-foreground">{market.installedMetadataLoading ? '正在核对市场版本和分类…' : updates && market.installedMetadataError ? '暂时无法确认可更新项' : '没有找到匹配的已安装插件'}</p><Button type="button" variant="outline" size="sm" onClick={resetInstalled}>清空筛选</Button></div>}
            </div>
          </div>
        </StudioEntrance>}
        <div data-marketplace-pagination className={`${studioContentWidth} shrink-0 @max-[500px]/studio:pb-3`}>
        {discover && !market.loading && market.catalog.total > 0 && <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 pt-2 text-[12px] text-muted-foreground"><span className="mr-auto">{limit} 条 / 页</span><span aria-label="市场分页信息">{market.catalog.offset + 1}–{Math.min(market.catalog.offset + limit, market.catalog.total)} / {market.catalog.total}</span>{market.catalog.total > limit && <><Button type="button" variant="outline" size="icon-sm" disabled={!market.catalog.offset} aria-label="市场上一页" onClick={() => onPatch({ offset: Math.max(0, market.catalog.offset - limit) })}><ArrowLeft className="size-3.5" /></Button><span>{Math.floor(market.catalog.offset / limit) + 1} / {Math.ceil(market.catalog.total / limit)}</span><Button type="button" variant="outline" size="icon-sm" disabled={market.catalog.offset + limit >= market.catalog.total} aria-label="市场下一页" onClick={() => onPatch({ offset: market.catalog.offset + limit })}><ArrowRight className="size-3.5" /></Button></>}</div>}
        {!discover && market.directoryKnown && <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 pt-2 text-[12px] text-muted-foreground"><span className="mr-auto">{installedPageSize} 条 / 页</span><span aria-label="已安装分页信息">{count ? installedPage * installedPageSize + 1 : 0}–{Math.min((installedPage + 1) * installedPageSize, count)} / {count}</span><Button type="button" variant="outline" size="icon-sm" aria-label="已安装上一页" disabled={!installedPage} onClick={() => setCursor({ criteria, page: installedPage - 1 })}><ArrowLeft className="size-3.5" /></Button><span>{installedPage + 1} / {lastInstalledPage + 1}</span><Button type="button" variant="outline" size="icon-sm" aria-label="已安装下一页" disabled={installedPage >= lastInstalledPage} onClick={() => setCursor({ criteria, page: installedPage + 1 })}><ArrowRight className="size-3.5" /></Button></div>}
        </div>
      </main></TabsContent>
    </Tabs>
    {inspection}
  </div></StudioCoverTransition>;
}
