import type { ReactNode, RefObject } from 'react';
import { ChevronLeft, ChevronRight, CloudUpload, FolderInput, RefreshCw, Search, SlidersHorizontal } from 'lucide-react';
import type { MarketplaceEntry, MarketplaceKind, MarketplaceQuery } from '../../model/index.ts';
import { marketplaceCategories } from '../../model/index.ts';
import type { PackageInfo } from '../api/index.ts';
import type { useMarketplace } from '../use-marketplace.ts';
import { categoryLabels, installedEntry } from '../presentation.ts';
import { Button, Input } from '../ui.tsx';
import { MarketplaceHero } from './hero.tsx';
import { MarketplaceOpening } from './opening.tsx';

export { MarketplacePreview } from './preview.tsx';

export interface MarketplaceShowcaseProps {
  market: ReturnType<typeof useMarketplace>;
  tab: string;
  onTabChange(tab: string): void;
  onPatch(value: Partial<MarketplaceQuery>): void;
  onClear(key: keyof MarketplaceQuery): void;
  onImport(): void;
  onUpload(): void;
  onFilters(): void;
  onResources(): void;
  onDetail(entry: MarketplaceEntry, button: HTMLButtonElement): void;
  detailTriggerRef?: ((entry: MarketplaceEntry) => RefObject<HTMLButtonElement | null> | undefined) | undefined;
  renderCard(entry: MarketplaceEntry, installed?: Pick<PackageInfo, 'version'>, removable?: boolean, removeDisabled?: boolean): ReactNode;
  audit: ReactNode;
  versionAction?: ReactNode;
}

const kinds: readonly { value: MarketplaceKind | undefined; label: string }[] = [
  { value: undefined, label: '全部条目' },
  { value: 'plugin', label: '插件' },
  { value: 'tool', label: '工具' },
  { value: 'config', label: '配置' },
  { value: 'distribution', label: '分发包' },
];

const filterChip = 'shrink-0 rounded-full border border-transparent px-3 py-1.5 text-[12px] text-[color:var(--text-muted)] transition-colors hover:bg-[color:var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6C4CF5] data-[current=true]:border-[#2B3D73] data-[current=true]:bg-[#2B3D73] data-[current=true]:text-white';

export function MarketplaceShowcase({
  market, tab, onTabChange, onPatch, onClear, onImport, onUpload, onFilters, onResources,
  onDetail, detailTriggerRef, renderCard, audit, versionAction,
}: MarketplaceShowcaseProps) {
  const discover = tab !== 'installed';
  const categories = market.query.kind ? marketplaceCategories[market.query.kind] : [...new Set(Object.values(marketplaceCategories).flat())];
  const advanced = [market.query.supports_mcp, market.query.platform, market.query.architecture, market.query.restart_policy, market.query.supports_agent]
    .filter((value) => value !== undefined).length;
  const hasFilters = Object.entries(market.query).some(([key, value]) => key !== 'limit' && key !== 'offset' && value !== undefined && value !== '');
  const limit = Math.max(1, market.catalog.limit);
  const page = Math.floor(market.catalog.offset / limit) + 1;
  const pages = Math.max(1, Math.ceil(market.catalog.total / limit));
  const selectKind = (value: MarketplaceKind | undefined) => {
    const next = { ...market.query, offset: 0 };
    delete next.kind;
    delete next.category;
    if (value) next.kind = value;
    market.setQuery(next);
  };

  return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3" data-marketplace-showcase>
    <header className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-5 gap-y-3">
      <h1 className="shrink-0 text-[25px]! leading-9! font-semibold! tracking-tight text-[color:var(--text-strong)]">资源市场</h1>
      <div className="flex h-9 min-w-0 max-w-[390px] flex-[1_1_15rem] items-center gap-2.5 rounded-lg border border-[color:var(--hairline)] bg-[color:var(--card)] px-3">
        <Search className="size-4 shrink-0 text-[color:var(--text-ghost)]" aria-hidden="true" />
        <Input aria-label="搜索市场" placeholder="搜索插件、工具或用途…" value={market.query.q ?? ''}
          onChange={(event) => onPatch({ q: event.target.value })}
          className="h-full w-full min-w-0 border-0 bg-transparent text-[12px] shadow-none" />
      </div>
      <div className="flex min-w-0 flex-[1_1_20rem] flex-wrap items-center justify-end gap-2 @max-[640px]/marketplace:justify-start">
        <Button variant="ghost" size="sm" disabled={market.loading} onClick={market.refresh} aria-label="刷新资源市场" title="刷新">
          <RefreshCw className={`size-4 ${market.loading ? 'animate-spin motion-reduce:animate-none' : ''}`} />
          <span className="sr-only">刷新</span>
        </Button>
        <Button variant="outline" size="sm" onClick={onImport}><FolderInput />本地导入</Button>
        {!discover && <Button variant="outline" size="sm" disabled={market.action.pending} onClick={onResources}>托管资源</Button>}
        <Button size="sm" onClick={onUpload}><CloudUpload />上传发布</Button>
        {versionAction}
      </div>
    </header>

    <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-3">
      <div className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#ECEAF3] p-1">
      {[
        { id: 'discover', label: '发现资源' },
        { id: 'installed', label: `已安装 ${market.installedEntries.length}` },
      ].map((item) => <button key={item.id} type="button" data-current={tab === item.id} aria-pressed={tab === item.id}
        onClick={() => onTabChange(item.id)}
        className="shrink-0 rounded-full px-5 py-1.5 text-[12px] text-[color:var(--text-muted)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6C4CF5] data-[current=true]:bg-white data-[current=true]:font-medium data-[current=true]:text-[#2B3D73]">
        {item.label}
      </button>)}
      </div>
    </div>

    <MarketplaceOpening pending={market.loading} visible={discover && !hasFilters && !market.error && (market.loading || market.catalog.entries.length > 0)}>
      {discover && !hasFilters && !market.loading && market.catalog.entries.length > 0 && <MarketplaceHero entries={market.catalog.entries} onDetail={onDetail} detailTriggerRef={detailTriggerRef} />}
    </MarketplaceOpening>

    {discover && <div className="flex min-w-0 shrink-0 flex-col gap-2 rounded-xl border border-[color:var(--hairline)] bg-[color:var(--card)] p-2.5">
      <nav aria-label="市场导航" className="flex min-w-0 flex-wrap items-center gap-1">
        {kinds.map((item) => <button key={item.label} type="button" data-current={market.query.kind === item.value}
          onClick={() => selectKind(item.value)} className={filterChip}>{item.label}</button>)}
        <span className="mx-2 h-4 w-px bg-[color:var(--hairline)]" />
        <button type="button" data-current={market.query.applies_to === 'deviceforge'}
          onClick={() => market.query.applies_to === 'deviceforge' ? onClear('applies_to') : onPatch({ applies_to: 'deviceforge' })}
          className={filterChip}>DeviceForge</button>
        <button type="button" data-current={market.query.applies_to === 'universal'}
          onClick={() => market.query.applies_to === 'universal' ? onClear('applies_to') : onPatch({ applies_to: 'universal' })}
          className={filterChip}>通用</button>
        <div className="min-w-0 flex-1" />
        <Button variant="ghost" size="sm" onClick={onFilters} aria-label="兼容性与能力筛选" className="shrink-0 text-[12px]"><SlidersHorizontal />筛选{advanced > 0 && <span>{advanced}</span>}</Button>
      </nav>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-[color:var(--hairline)] px-3 pt-2">
        <button type="button" data-current={!market.query.category} onClick={() => onClear('category')}
          className="rounded-sm text-[12px] text-[color:var(--text-muted)] focus-visible:ring-2 focus-visible:ring-[color:var(--primary)] data-[current=true]:font-medium data-[current=true]:text-[color:var(--text-strong)]">全部分类</button>
        {categories.map((value) => <button key={value} type="button" data-current={market.query.category === value}
          onClick={() => market.query.category === value ? onClear('category') : onPatch({ category: value })}
          className="rounded-sm text-[12px] text-[color:var(--text-muted)] transition-colors hover:text-[color:var(--text-strong)] focus-visible:ring-2 focus-visible:ring-[color:var(--primary)] data-[current=true]:font-medium data-[current=true]:text-[color:var(--primary)]">
          {categoryLabels[value] ?? value}
        </button>)}
      </div>
    </div>}

    {market.error && <div role="alert" className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-[color:var(--warning)]/30 bg-[color:var(--warning)]/8 px-4 py-3 text-[12px] text-[color:var(--text-body)]">
      <span className="font-medium text-[color:var(--warning)]">资源服务不可用</span>
      <span className="min-w-0 flex-1 break-words">{market.error}</span>
      <Button variant="outline" size="sm" onClick={market.refresh}>重试</Button>
    </div>}
    {Boolean(market.packageError) && <p role="alert" className="text-[12px] text-[color:var(--warning)]">安装目录读取失败，请刷新重试。</p>}
    {!discover && market.installedMetadataError && <p role="status" className="text-[12px] text-[color:var(--text-muted)]">市场描述暂不可用，仍可配置和管理已安装的插件。</p>}
    {!discover && audit}

    <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3" aria-label={discover ? '市场资源目录' : '已安装插件目录'}>
      <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-[14px]! font-medium! text-[color:var(--text-strong)]">{discover ? hasFilters ? '搜索结果' : '全部资源' : '已安装插件'}</h2>
        </div>
        <span aria-live="polite" className="text-[11px] text-[color:var(--text-faint)]">{market.loading && discover ? '正在检索…' : discover ? `${market.catalog.total} 个结果` : `${market.installedEntries.length} 项已安装`}</span>
        <div className="flex-1" />
        {discover && hasFilters && <button type="button" onClick={() => market.setQuery({ limit: 24 })} className="rounded px-2 py-1 text-[11px] text-[color:var(--primary)] focus-visible:ring-2 focus-visible:ring-[color:var(--primary)]">清空筛选</button>}
      </div>

      <div data-marketplace-grid aria-busy={discover && market.loading}
        className={discover
          ? 'grid min-h-0 min-w-0 content-start items-start gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,19rem),1fr))]'
          : 'flex min-h-0 min-w-0 flex-col gap-2'}>
        {discover ? market.catalog.entries.map((entry) => renderCard(entry, installedEntry(entry, market.packages, market.installations)))
          : market.installedEntries.map(({ entry, installed, removable, removeDisabled }) => renderCard(entry, installed, removable, removeDisabled))}
      </div>

      {discover && market.loading && <div role="status" aria-label="正在读取市场资源" className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,19rem),1fr))]">
        <span className="sr-only">正在读取市场资源…</span>
        {[0, 1, 2].map((slot) => <div key={slot} aria-hidden="true" className="h-56 overflow-hidden rounded-2xl border border-[color:var(--hairline)] bg-[color:var(--card)]">
          <div className="h-28 animate-pulse bg-[color:var(--accent)] motion-reduce:animate-none" />
          <div className="flex items-center gap-3 p-4"><div className="size-10 shrink-0 animate-pulse rounded-xl bg-[color:var(--accent)] motion-reduce:animate-none" /><div className="flex-1 space-y-2"><div className="h-3 w-2/3 animate-pulse rounded bg-[color:var(--accent)] motion-reduce:animate-none" /><div className="h-2 w-1/3 animate-pulse rounded bg-[color:var(--surface-hover)] motion-reduce:animate-none" /></div><span className="h-7 w-14 animate-pulse rounded-md bg-[color:var(--accent)] motion-reduce:animate-none" /></div>
          <div className="mx-4 h-3 w-4/5 animate-pulse rounded bg-[color:var(--surface-hover)] motion-reduce:animate-none" />
        </div>)}
      </div>}
      {discover && !market.loading && !market.error && market.catalog.entries.length === 0 && <div className="flex min-h-40 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-[color:var(--hairline)] text-[13px] text-[color:var(--text-faint)]">
        <p>{hasFilters ? '没有匹配的资源' : '这个市场暂时还没有资源'}</p>
        <Button variant="outline" size="sm" onClick={hasFilters ? () => market.setQuery({ limit: 24 }) : onImport}>{hasFilters ? '清空筛选' : '本地导入'}</Button>
      </div>}
      {!discover && !market.directoryKnown && <p role="status" className="text-[12px] text-[color:var(--text-muted)]">{market.directoryPending ? '正在读取安装目录…' : '安装目录尚未确认，请刷新后再判断是否已安装。'}</p>}
      {!discover && market.directoryKnown && !market.installedEntries.length && <div className="flex min-h-40 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-[color:var(--hairline)] text-[13px] text-[color:var(--text-faint)]">
        <p>还没有安装插件</p><Button variant="outline" size="sm" onClick={() => onTabChange('discover')}>发现资源</Button>
      </div>}

      {discover && pages > 1 && <div className="flex shrink-0 items-center justify-end gap-2 pt-2">
        <Button variant="ghost" size="sm" disabled={market.loading || !market.catalog.offset} onClick={() => onPatch({ offset: Math.max(0, market.catalog.offset - limit) })}><ChevronLeft />上一页</Button>
        <span className="text-[12px] text-[color:var(--text-faint)]">{page} / {pages}</span>
        <Button variant="ghost" size="sm" disabled={market.loading || market.catalog.offset + limit >= market.catalog.total} onClick={() => onPatch({ offset: market.catalog.offset + limit })}>下一页<ChevronRight /></Button>
      </div>}
    </section>
  </div>;
}
