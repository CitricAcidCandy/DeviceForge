import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import { useReducedMotion } from 'motion/react';
import { AlertCircle, ArrowLeft, ArrowRight, CloudUpload, FolderInput, PackageCheck, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react';
import type { MarketplaceEntry, MarketplaceKind, MarketplaceQuery } from '../../model/index.ts';
import { marketplaceCategories } from '../../model/index.ts';
import type { useMarketplace } from '../use-marketplace.ts';
import type { PackageInfo } from '../api/index.ts';
import { categoryLabels, installedEntry, mcpLabels, restartLabels } from '../presentation.ts';
import { isReleaseEntry } from '../installations.ts';
import { StudioEntrance } from './opening.tsx';
import { Directory, type DirectoryActions } from './directory.tsx';
import { BlurFade } from './library/blur-fade.tsx';
import { Card, CardFooter, CardHeader, CardTitle } from './library/card.tsx';
import { studioTheme } from './theme.ts';
import { StudioCoverTransition } from './cover-transition.tsx';
import { studioContentWidth, studioScrollContent, studioScrollViewport } from './scroll.ts';
import { describeStudioState, installedIdentity, installedPageSize, matchesInstalled, reconcileInstalledCatalogue, type InstalledCatalogueSelection, type InstalledSort, type InstalledStatusFilter, type StudioStateInput } from './installed-catalogue.ts';

export interface MarketplaceStudioProps extends Partial<DirectoryActions> {
  market: ReturnType<typeof useMarketplace>;
  visible?: boolean;
  tab: string;
  onTabChange(value: string): void;
  onPatch(query: Partial<MarketplaceQuery>): void;
  onClear(key: keyof MarketplaceQuery): void;
  onImport(): void;
  onUpload(): void;
  onResources(): void;
  renderCard(entry: MarketplaceEntry, installed?: Pick<PackageInfo, 'version'>, removable?: boolean, removeDisabled?: boolean): ReactNode;
  versionAction?: ReactNode;
  inspection?: ReactNode;
}
const kinds: readonly { value: MarketplaceKind | undefined; label: string }[] = [
  { value: undefined, label: '全部条目' }, { value: 'plugin', label: '插件' }, { value: 'tool', label: '工具' }, { value: 'config', label: '配置' }, { value: 'distribution', label: '分发包' },
];
export const discoverCatalogueGrid = 'grid min-w-0 grid-cols-1 items-start gap-5 pt-1 @[560px]/catalogue:grid-cols-2 @[840px]/catalogue:grid-cols-3 @[1000px]/catalogue:grid-cols-4 @[1320px]/catalogue:grid-cols-5';
export const installedCatalogueGrid = 'grid min-w-0 grid-cols-1 items-stretch gap-5 pt-1 @[560px]/catalogue:grid-cols-2 @[840px]/catalogue:grid-cols-3 @[1000px]/catalogue:grid-cols-4 @[1320px]/catalogue:grid-cols-5';

function CatalogueSelect({ label, value, onChange, options, allLabel }: {
  label: string; value: string; onChange(value: string): void;
  options: readonly (readonly [string, string])[]; allLabel?: string;
}) {
  const { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } = hostUi();
  return <Select value={value || '__all__'} onValueChange={(next) => onChange(next === '__all__' ? '' : next)}>
    <SelectTrigger aria-label={label} className="min-w-28"><SelectValue /></SelectTrigger>
    <SelectContent position="popper" align="start">
      {allLabel && <SelectItem value="__all__">{allLabel}</SelectItem>}
      {options.map(([option, text]) => <SelectItem key={option} value={option}>{text}</SelectItem>)}
    </SelectContent>
  </Select>;
}

export function MarketplaceStudio({ market, visible = true, tab, onTabChange, onPatch, onClear, onImport, onUpload, onResources, renderCard, versionAction, inspection, onOpen, onDependencies, onConfigure }: MarketplaceStudioProps) {
  const { Alert, AlertDescription, Button, Input, Tabs, TabsList, TabsTrigger, TabsContent } = hostUi();
  const reducedMotion = useReducedMotion();
  const skipMotion = reducedMotion || !visible || !!inspection;
  const discover = tab === 'discover';
  const [cards, setCards] = useState(false);
  const [moreFilters, setMoreFilters] = useState(false);
  const [installedStatus, setInstalledStatus] = useState<InstalledStatusFilter>('all');
  const [installedSort, setInstalledSort] = useState<InstalledSort>('directory');
  const [installedRevision, setInstalledRevision] = useState(0);
  const [selection, setSelection] = useState<InstalledCatalogueSelection | null>(null);
  const [cursor, setCursor] = useState({ criteria: '', page: 0 });
  const viewport = useRef<HTMLDivElement>(null);
  const categories = market.query.kind ? marketplaceCategories[market.query.kind] : [...new Set(Object.values(marketplaceCategories).flat())];
  const filtered = discover ? Object.entries(market.query).some(([key, value]) => key !== 'limit' && key !== 'offset' && value !== undefined && value !== '') : !!market.query.q?.trim() || installedStatus !== 'all';
  const selectKind = (value: MarketplaceKind | undefined) => {
    const next = { ...market.query, offset: 0 };
    delete next.kind; delete next.category;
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
    { key: 'applies_to', label: '适用范围', options: [['deviceforge', 'DeviceForge'], ['universal', '通用']] },
    { key: 'supports_mcp', label: 'MCP', options: Object.entries(mcpLabels) },
    { key: 'supports_agent', label: 'Agent', options: [['true', '支持调用'], ['false', '不支持']] },
    { key: 'restart_policy', label: '应用方式', options: Object.entries(restartLabels) },
  ];
  const search = market.query.q ?? '';
  const installations = new Map(market.installations.map((item) => [item.id, item]));
  const clients = new Map(market.installationClients.map((item) => [`${item.id}:${item.revision}`, item]));
  const cleanup = new Set(market.cleanupWarnings);
  const criteria = JSON.stringify([search, installedStatus, installedSort, installedRevision]);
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
    return managed && !market.enabledKnown || operation?.phase === 'unknown' ? { ...state, enabled: undefined, attention: true, label: '待确认' } : state;
  };
  const reconciled = reconcileInstalledCatalogue(selection, market.installedEntries, { criteria, search, status: installedStatus, sort: installedSort, stateFor });
  const attentionCount = discover || !market.directoryKnown ? 0 : market.installedEntries.filter(item =>
    matchesInstalled(item.entry, stateFor(item), search, 'attention')).length;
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
  const resultKey = JSON.stringify(discover ? ['discover', market.query, market.catalog.offset, market.catalog.entries.map((entry) => `${entry.source}:${entry.id}:${entry.version}`)]
    : ['installed', criteria, installedPage, pageEntries.map(({ entry }) => installedIdentity(entry))]);
  const refresh = () => { setInstalledRevision((value) => value + 1); market.refresh(); };
  const resetInstalled = () => { setInstalledStatus('all'); onClear('q'); };
  useLayoutEffect(() => { if (viewport.current) viewport.current.scrollTop = 0; }, [discover, criteria, installedPage, market.catalog.offset]);
  return <StudioCoverTransition active={visible} inspecting={Boolean(inspection)}><div className={`${studioTheme} @container/studio flex min-h-0 min-w-0 flex-1 flex-col`} data-marketplace-studio>
    <Tabs value={tab} onValueChange={onTabChange} data-marketplace-directory hidden={Boolean(inspection)} aria-hidden={Boolean(inspection)} inert={Boolean(inspection)} className={`${inspection ? 'hidden' : 'flex'} min-h-0 min-w-0 flex-1 flex-col gap-0 pt-6 pb-5`}>
      <div data-marketplace-controls className={`${studioContentWidth} shrink-0`}>
        <div className="flex min-w-0 flex-wrap items-center gap-3 border-b pb-3">
          <nav aria-label="市场工作区" className="shrink-0">
            <TabsList className="mb-0 h-9 gap-1 rounded-lg border-0 bg-muted p-1 @max-[640px]:min-h-9 @max-[640px]:gap-1">
              <TabsTrigger value="discover" aria-label="发现资源" aria-current={discover ? 'page' : undefined} data-current={discover} className="h-7 flex-none rounded-md border-0 px-3 py-1 text-[13px] data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-sm @max-[640px]:min-h-7 @max-[640px]:flex-none">发现</TabsTrigger>
              <TabsTrigger value="installed" aria-current={!discover ? 'page' : undefined} data-current={!discover} className="h-7 flex-none rounded-md border-0 px-3 py-1 text-[13px] data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-sm @max-[640px]:min-h-7 @max-[640px]:flex-none">已安装 <span className="ml-1 text-[11px]">{market.installedEntries.length}</span></TabsTrigger>
            </TabsList>
          </nav>
          <div className="relative ml-auto min-w-48 flex-1 @max-[520px]/studio:order-3 @max-[520px]/studio:basis-full"><Search aria-hidden="true" className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
            <Input aria-label="搜索市场" value={market.query.q ?? ''} onChange={(event) => onPatch({ q: event.target.value })} placeholder={discover ? '搜索插件、工具…' : '搜索已安装资源…'} className="h-9 pl-9" />
          </div>
          <Button type="button" variant="ghost" size="icon-sm" onClick={refresh} disabled={discover ? market.loading : market.directoryPending} aria-label="刷新资源市场"><RefreshCw className="size-4" /></Button>
          {!discover && <Button type="button" variant="outline" size="sm" disabled={market.action.pending} onClick={onResources}>托管资源</Button>}
          <Button type="button" variant="ghost" aria-label="本地导入" onClick={onImport}><FolderInput />导入</Button>
          <Button type="button" aria-label="上传发布" onClick={onUpload}><CloudUpload />上传发布</Button>
        </div>
        <div className="flex min-h-[74px] min-w-0 flex-wrap items-center gap-2 py-2">
          {discover && <nav aria-label="市场导航" className="flex flex-wrap gap-1">{kinds.map((item) => <Button type="button" key={item.label} variant="ghost" className="aria-pressed:bg-studio-selected" size="sm" aria-label={item.label} aria-pressed={market.query.kind === item.value} data-current={market.query.kind === item.value} onClick={() => selectKind(item.value)}>{item.value ? item.label : '全部'}</Button>)}</nav>}
            {discover ? <>
              <CatalogueSelect label="用途分类" value={market.query.category ?? ''} allLabel="全部用途" options={categories.map((category) => [category, categoryLabels[category] ?? category])} onChange={(value) => value ? onPatch({ category: value }) : onClear('category')} />
              <Button type="button" variant="ghost" size="sm" aria-label="兼容性与能力筛选" aria-expanded={moreFilters} onClick={() => setMoreFilters((value) => !value)}><SlidersHorizontal className="size-4" />高级筛选</Button>
            </> : <>
              <CatalogueSelect label="已安装状态" value={installedStatus} options={[[ 'all', '全部状态' ], [ 'enabled', '已启用' ], [ 'disabled', '已停用' ], [ 'updates', '可更新' ], [ 'attention', '需要处理' ]]} onChange={(value) => { if (value === 'all' || value === 'enabled' || value === 'disabled' || value === 'updates' || value === 'attention') setInstalledStatus(value); }} />
              <CatalogueSelect label="已安装排序" value={installedSort} options={[[ 'directory', '目录顺序' ], [ 'name', '名称排序' ]]} onChange={(value) => { if (value === 'directory' || value === 'name') setInstalledSort(value); }} />
              {(attentionCount > 0 || installedStatus === 'attention') && <Button type="button" size="sm" variant="ghost" aria-pressed={installedStatus === 'attention'}
                className="aria-pressed:bg-studio-selected" onClick={() => setInstalledStatus(installedStatus === 'attention' ? 'all' : 'attention')}>
                <AlertCircle aria-hidden="true" className="size-4 text-warning" />待处理 <span className="font-mono tabular-nums">{attentionCount}</span>
              </Button>}
            </>}
          {onOpen && <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={() => setCards(!cards)}>{cards ? '列表' : '卡片'}</Button>}
          {versionAction}
        </div>
        {filtered && <div className="mb-4 flex shrink-0 items-center justify-between gap-4 text-[12px] text-muted-foreground"><span aria-live="polite">{market.loading && discover ? '正在更新' : `${count} 个结果`}</span><Button type="button" variant="ghost" size="sm" onClick={discover ? () => market.setQuery({ limit: 24 }) : resetInstalled}><X className="size-3.5" />清空筛选</Button></div>}
        {discover && moreFilters && <BlurFade duration={0.16} offset={4} blur="2px" {...(skipMotion ? { initial: false, transition: { duration: 0, delay: 0 } } : {})} className="mb-4 grid shrink-0 grid-cols-3 gap-4 rounded-lg border bg-muted/30 p-4 @max-[640px]/studio:grid-cols-2 @max-[440px]/studio:grid-cols-1">
          {advancedOptions.map((item) => <div key={item.key} className="min-w-0 space-y-1.5 text-[12px] text-muted-foreground"><p>{item.label}</p><CatalogueSelect label={item.label} value={String(market.query[item.key] ?? '')} allLabel="不限" onChange={(value) => advancedSet(item.key, value)} options={item.options} /></div>)}
        </BlurFade>}
        {discover && market.error && <Alert className="mb-4"><AlertCircle /><AlertDescription className="flex w-full flex-wrap items-center justify-between gap-3"><span>{market.error}</span><Button type="button" variant="outline" size="sm" onClick={refresh}>重试</Button></AlertDescription></Alert>}
        {!market.directoryPending && (Boolean(market.packageError) || !market.directoryKnown) && <Alert data-marketplace-directory-alert className="mb-4"><AlertCircle /><AlertDescription className="flex w-full flex-wrap items-center justify-between gap-3"><span>{market.packageError ? '安装目录读取失败，请刷新后重试。' : '安装目录尚未确认，请刷新。'}</span><Button type="button" variant="outline" size="sm" disabled={market.directoryPending} onClick={refresh}>刷新</Button></AlertDescription></Alert>}
        {!discover && market.installedMetadataError && <p role="status" className="mb-3 text-[12px] text-muted-foreground">市场描述暂不可用，仍可管理已安装插件。</p>}
      </div>
      <TabsContent value={tab} forceMount asChild><main className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">
        {!cards && onOpen && onDependencies && !waiting && (discover ? market.catalog.entries.length : pageEntries.length) > 0 ? <Directory viewport={viewport} market={market} discover={discover} installedPage={pageEntries} stateFor={stateFor} onOpen={onOpen} onDependencies={onDependencies} onConfigure={onConfigure} /> : <StudioEntrance pending={waiting} active={visible && !inspection}>
          <div ref={viewport} data-marketplace-scroll className={studioScrollViewport}>
            <BlurFade key={resultKey} duration={0.18} offset={4} blur="2px" {...(skipMotion || waiting ? { initial: false, transition: { duration: 0, delay: 0 } } : {})} className={`@container/catalogue ${studioScrollContent} pb-4`}>
            {discover && market.loading ? <div role="status" aria-label="正在加载市场资源" className={discoverCatalogueGrid}>{[0, 1, 2, 3, 4, 5].map((value) => <Card key={value} aria-hidden="true" className="min-h-[380px] min-w-0 gap-0 py-0"><CardHeader className="grid-rows-none gap-0 p-0"><div className="relative h-56 overflow-hidden rounded-t-xl bg-muted"><div className="absolute bottom-5 left-5 size-14 animate-pulse rounded-xl bg-card motion-reduce:animate-none" /><div className="absolute top-4 right-4 h-6 w-14 rounded bg-card/80" /></div><CardTitle className="min-h-[100px] px-5 py-5"><div className="h-6 w-3/4 rounded bg-muted" /></CardTitle></CardHeader><CardFooter className="mt-auto min-h-14 justify-between rounded-b-xl border-t border-border bg-card px-5"><div className="h-8 w-16 rounded bg-muted" /><div className="h-4 w-12 rounded bg-muted" /></CardFooter></Card>)}<span className="sr-only">正在加载市场资源</span></div> : <div data-marketplace-catalogue data-marketplace-cover-catalogue data-catalogue-layout={discover ? 'discover' : 'installed'} className={discover ? discoverCatalogueGrid : installedCatalogueGrid}>
              {discover ? market.catalog.entries.map((entry) => renderCard(entry, installedEntry(entry, market.packages, market.installations))) : pageEntries.map(({ entry, installed, removable, removeDisabled }) => renderCard(entry, installed, removable, removeDisabled))}
            </div>}
            {discover && !market.loading && !market.error && market.catalog.entries.length === 0 && <div className="grid min-h-56 content-center justify-items-center gap-3 text-center"><Search className="mb-1 size-7 stroke-1 text-faint" /><p className="text-[13px] text-muted-foreground">{filtered ? '没有找到匹配资源' : '市场还没有资源'}</p><Button type="button" variant="outline" size="sm" onClick={filtered ? () => market.setQuery({ limit: 24 }) : onImport}>{filtered ? '清空筛选' : '本地导入'}</Button></div>}
            {!discover && market.directoryKnown && !market.installedEntries.length && <div className="grid min-h-56 content-center justify-items-center gap-3"><PackageCheck className="size-7 stroke-1 text-faint" /><p className="text-[13px] text-muted-foreground">还没有安装插件</p><Button type="button" variant="outline" size="sm" onClick={() => onTabChange('discover')}>发现资源</Button></div>}
            {!discover && market.installedEntries.length > 0 && !installedEntries.length && <div className="grid min-h-56 content-center justify-items-center gap-3"><Search className="size-7 stroke-1 text-faint" /><p className="text-[13px] text-muted-foreground">没有找到匹配的已安装插件</p><Button type="button" variant="outline" size="sm" onClick={resetInstalled}>清空筛选</Button></div>}
            </BlurFade>
          </div>
        </StudioEntrance>}
        <div data-marketplace-pagination className={`${studioContentWidth} shrink-0 pr-44! @max-[500px]/studio:pr-5! @max-[500px]/studio:pb-16`}>
        {discover && !market.loading && market.catalog.total > 0 && <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 pt-4 text-[12px] text-muted-foreground"><span className="mr-auto">{limit} 条 / 页</span><span aria-label="市场分页信息">{market.catalog.offset + 1}–{Math.min(market.catalog.offset + limit, market.catalog.total)} / {market.catalog.total}</span>{market.catalog.total > limit && <><Button type="button" variant="outline" size="icon-sm" disabled={!market.catalog.offset} aria-label="市场上一页" onClick={() => onPatch({ offset: Math.max(0, market.catalog.offset - limit) })}><ArrowLeft className="size-3.5" /></Button><span>{Math.floor(market.catalog.offset / limit) + 1} / {Math.ceil(market.catalog.total / limit)}</span><Button type="button" variant="outline" size="icon-sm" disabled={market.catalog.offset + limit >= market.catalog.total} aria-label="市场下一页" onClick={() => onPatch({ offset: market.catalog.offset + limit })}><ArrowRight className="size-3.5" /></Button></>}</div>}
        {!discover && market.directoryKnown && <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 pt-4 text-[12px] text-muted-foreground"><span className="mr-auto">{installedPageSize} 条 / 页</span><span aria-label="已安装分页信息">{count ? installedPage * installedPageSize + 1 : 0}–{Math.min((installedPage + 1) * installedPageSize, count)} / {count}</span><Button type="button" variant="outline" size="icon-sm" aria-label="已安装上一页" disabled={!installedPage} onClick={() => setCursor({ criteria, page: installedPage - 1 })}><ArrowLeft className="size-3.5" /></Button><span>{installedPage + 1} / {lastInstalledPage + 1}</span><Button type="button" variant="outline" size="icon-sm" aria-label="已安装下一页" disabled={installedPage >= lastInstalledPage} onClick={() => setCursor({ criteria, page: installedPage + 1 })}><ArrowRight className="size-3.5" /></Button></div>}
        </div>
      </main></TabsContent>
    </Tabs>
    {inspection}
  </div></StudioCoverTransition>;
}
