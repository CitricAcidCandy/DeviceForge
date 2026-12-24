import { windowsInstaller } from '../distribution.ts';
import { Button } from '../ui.tsx';
import { VersionTag } from './card.tsx';
import { useMemo, useState, type RefObject } from 'react';
import { ArrowRight, ArrowUp, ArrowUpRight, Check, ChevronRight, CircleAlert } from 'lucide-react';
import type { MarketplaceEntry } from '../../model/index.ts';
import type { useMarketplace } from '../use-marketplace.ts';
import { dependencyTarget } from '../components/PluginDependencies/target.ts';
import { installationRequiresRecovery, isLegacyCleanupWarning, isReleaseEntry } from '../installations.ts';
import { entryConfigurationTargets, installBlock, restartLabels } from '../presentation.ts';
import { catalogueCategories, componentLabel, installedIdentity, type InstalledCatalogueEntry, type StudioRowState, type StudioStateInput } from './installed-catalogue.ts';
import { platformName } from './identity.ts';
import { StudioToggle } from './toggle.tsx';
import { StudioStack, StudioPreview, StudioStripes } from './preview.tsx';
import { studioSegment } from './theme.ts';

export interface DirectoryActions {
  onOpen(entry: MarketplaceEntry, action: 'detail' | 'preview' | 'manage' | 'install', button: HTMLButtonElement): void;
  onDependencies(entry: MarketplaceEntry): void;
  onConfigure?: ((entry: MarketplaceEntry) => void) | undefined;
}

function Cover({ entry, label, attention }: { entry: MarketplaceEntry; label: string; attention: boolean }) {
  return <header className="pb-4">
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-studio-legend">
      <p className="flex min-w-0 items-center gap-2"><StudioStripes />{[componentLabel(entry), entry.author].filter(Boolean).join(' · ')}</p>
      {label && <span className={attention ? 'inline-flex items-center gap-1 font-semibold text-[color-mix(in_srgb,var(--warning)_60%,var(--foreground))]' : 'font-medium'}>
        {attention && <CircleAlert aria-hidden className="size-3.5" />}{label}
      </span>}
    </div>
    <div className="mt-3 flex min-h-24 items-center justify-between overflow-hidden bg-studio-black text-studio-white">
      <div className="min-w-0 flex-1 py-3 pl-5 @max-[285px]/summary:pl-3">
        <span aria-hidden className="mb-2 block h-1 w-7 -skew-x-[26deg] bg-studio-lime" />
        <h2 className="text-[27px] leading-tight font-bold tracking-tight text-balance @max-[285px]/summary:text-xl">{entry.name}</h2>
        <p title={entry.id} className="mt-1 truncate select-text font-mono text-xs text-studio-muted">{entry.id}</p>
      </div>
      <StudioStack entry={entry} />
    </div>
    {(entry.summary || entry.description) && <p className="mt-3 line-clamp-3 text-sm leading-6">{entry.summary || entry.description}</p>}
  </header>;
}

function RowStatus({ label, attention, update }: Pick<StudioRowState, 'label' | 'attention' | 'update'>) {
  const pill = 'inline-flex min-h-[22px] items-center gap-1 rounded-full border bg-transparent px-[9px] py-0.5 text-xs font-semibold whitespace-nowrap';
  const tone = attention ? 'border-[#CB8437] text-[#8A4700]' : label === '已启用'
    ? 'border-[#969CB1] text-[#41465B]' : 'border-[#ADB2C1] text-studio-legend';
  return <>
    {label && (attention || !update) && <span className={pill + ' ' + tone}>
      {attention && <CircleAlert aria-hidden className="size-3.5" />}{label}
    </span>}
    {update && <span className={pill + ' border-[#49976A] text-[#16643D]'}><ArrowUp aria-hidden className="size-3.5" />可更新</span>}
  </>;
}

function VersionSummary({ local, market, update }: { local: string | undefined; market: string; update: boolean }) {
  const compare = !!local && local !== market;
  const longVersion = Math.max(local?.length ?? 0, market.length) > 9;
  const numberClass = 'mt-1 select-text font-mono font-semibold tracking-tight ' + (longVersion ? 'text-base' : 'text-[22px] leading-7 @max-[285px]/summary:text-lg');
  return <div className={`flex justify-between gap-3 border-y border-t-2 border-t-studio-black py-3.5 text-xs text-studio-legend ${longVersion ? 'flex-col' : 'items-center'}`}>
    {compare && <>
      <dl className="min-w-0 flex-1"><dt>已安装</dt><dd className={numberClass}>{local}</dd></dl>
      {!longVersion && (update ? <ArrowRight aria-hidden className="size-5 shrink-0 text-studio-black" /> : <span aria-hidden className="h-9 border-l" />)}
    </>}
    <dl className="min-w-0 flex-1">
      <dt className="flex flex-wrap items-center justify-between gap-1">市场版本{update && <strong className="text-studio-black">可更新</strong>}</dt>
      <dd className={numberClass + ' text-studio-black'}>{market}</dd>
    </dl>
    {local === market && <span className="inline-flex shrink-0 items-center gap-1 font-medium"><Check aria-hidden className="size-4" />版本一致</span>}
  </div>;
}

export function Directory({ viewport, market, discover, installedPage, stateFor, onOpen, onDependencies, onConfigure }: DirectoryActions & {
  viewport: RefObject<HTMLDivElement | null>;
  market: ReturnType<typeof useMarketplace>; discover: boolean; installedPage: readonly InstalledCatalogueEntry[];
  stateFor(item: Pick<StudioStateInput, 'entry' | 'installed'>): StudioRowState;
}) {
  const [selection, setSelection] = useState('');
  const rows = useMemo(() => {
    const local = new Map(market.installedEntries.map(item => [installedIdentity(item.entry), item.installed]));
    const entries = discover ? market.catalog.entries : installedPage.map(item => item.entry);
    const names = new Set<string>();
    const duplicates = new Set<string>();
    for (const { name } of entries) {
      if (names.has(name)) duplicates.add(name);
      names.add(name);
    }
    const search = market.query.q?.trim().toLowerCase();
    const installations = new Map(market.installations.map(item => [item.id, item]));
    return entries.map(entry => {
      const identity = installedIdentity(entry);
      const key = discover ? `${entry.source}:${identity}:${entry.version}` : identity;
      const installation = isReleaseEntry(entry) ? installations.get(entry.id) : undefined;
      const installed = local.get(identity);
      const bundled = entry.details['bundled'] === true;
      const state = stateFor({ entry, installed });
      const recovery = installationRequiresRecovery(installation);
      const blocked = recovery ? '安装恢复受阻' : installBlock(entry);
      const checking = !market.directoryKnown || market.enabledOperations.has(identity) || ((bundled || installation) && !market.enabledKnown);
      const cleanup = isLegacyCleanupWarning(installation) ? installation?.failure?.reason : null;
      const label = entry.kind !== 'plugin' ? '' : !market.directoryKnown ? '未确认' : state.label || '未安装';
      const actionable = installed && !bundled && !recovery && !checking;
      const issue = actionable && state.requirement === 'dependencies' && dependencyTarget(entry)
        ? { title: '查看依赖', open: () => onDependencies(entry) }
        : actionable && state.requirement === 'configuration' && onConfigure && entryConfigurationTargets(entry, market.installations).length
          ? { title: '去配置', open: () => onConfigure(entry) } : null;
      const install = entry.kind === 'plugin' && (!installed || state.update);
      const operation = market.enabledOperations.get(identity);
      const toggle = entry.kind === 'plugin' && (bundled || installation) && <StudioToggle
        name={entry.name} enabled={market.directoryKnown ? state.enabled : undefined}
        busy={market.action.pending || market.directoryPending} pending={operation?.phase === 'pending'}
        checking={operation?.checking ?? false} disabled={!!recovery && !state.enabled}
        onChange={value => bundled ? market.setBundledEnabled(entry.id, value)
          : installation && market.setInstallationEnabled(installation.id, installation.revision, value)}
        onCheck={() => market.checkEnabledState(identity)} />;
      const update = market.directoryKnown && state.update;
      const categories = catalogueCategories(entry);
      const subtitle = duplicates.has(entry.name) || (search && entry.id.toLowerCase().includes(search)) ? entry.id : '';
      return { entry, key, installed, toggle, label, issue, cleanup, attention: state.attention, install, update, blocked, subtitle, categories };
    });
  }, [market, discover, installedPage, stateFor, onDependencies, onConfigure]);
  const current = rows.find(row => row.key === selection) ?? rows[0];
  if (!current) return null;
  const { entry, installed, issue, install, blocked } = current;
  const columns = 'grid-cols-[32px_minmax(0,2fr)_minmax(0,1fr)_minmax(118px,1fr)_184px]';
  const table = '@min-[820px]/results:grid @min-[820px]/results:gap-4 ' + columns;
  return <div className={`mx-auto grid min-h-0 w-full max-w-[1504px] flex-1 gap-6 px-8 text-studio-black @max-[940px]/studio:gap-4 @max-[800px]/studio:px-5 ${discover ? 'grid-cols-[minmax(0,1fr)_minmax(272px,32%)] @max-[780px]/studio:grid-cols-1' : 'grid-cols-1'}`}>
    <div ref={viewport} data-marketplace-scroll className="@container/results min-h-0 overflow-y-auto overscroll-contain border-t [scrollbar-width:thin]">
      <div data-marketplace-catalogue data-catalogue-layout={discover ? 'discover' : 'installed'}>
        {!discover && <div aria-hidden className={`sticky top-0 z-10 hidden h-10 items-center border-b bg-background px-4 text-xs text-studio-legend ${table}`}>
          <span className="h-2 bg-[repeating-linear-gradient(90deg,currentColor_0_1px,transparent_1px_5px)] opacity-50" /><span>插件</span><span>分类</span><span>状态</span>
          <div className="grid grid-cols-[88px_84px] gap-3 text-center"><span>启用</span><span>操作</span></div>
        </div>}
        {rows.map(row => <article key={row.key} data-studio-card data-entry-key={discover ? `${row.entry.source}:${row.entry.id}:${row.entry.version}` : row.key} data-current={discover && row === current}
          className={`relative flex min-h-20 items-center gap-4 border-b px-4 py-3 transition-colors hover:bg-studio-action-soft data-[current=true]:bg-studio-selected motion-reduce:transition-none @max-[540px]/results:flex-wrap @max-[540px]/results:gap-2 @max-[540px]/results:px-2 ${discover ? 'border-l-[3px] border-l-transparent data-[current=true]:border-l-studio-black' : table}`}>
          {discover && <button type="button" aria-pressed={row === current} aria-label={`选择 ${row.entry.name}`}
            className="absolute inset-0 cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring @max-[780px]/studio:hidden"
            onClick={() => setSelection(row.key)} />}
          <StudioPreview entry={row.entry} compact selected={discover && row === current} onOpen={button => onOpen(row.entry, 'preview', button)} />
          <div className="pointer-events-none relative min-w-0 flex-1 @max-[540px]/results:basis-[calc(100%-56px)]">
            <button type="button" data-resource-title title={row.entry.id} aria-label={`查看 ${row.entry.name} 详情`} onClick={event => onOpen(row.entry, 'detail', event.currentTarget)}
              className="pointer-events-auto block max-w-full truncate text-left text-[15px] font-semibold hover:underline focus-visible:outline-ring">{row.entry.name}</button>
            <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2">
              <VersionTag version={row.installed?.version || row.entry.version} />
              {row.update && <span className="font-mono text-xs text-studio-legend [overflow-wrap:anywhere]">→ {row.entry.version}</span>}
              {!discover && <span className="truncate text-xs text-studio-legend @min-[820px]/results:hidden">{row.categories.join(' / ')}</span>}
            </div>
            {row.subtitle && <p className="mt-0.5 truncate font-mono text-xs text-studio-legend">{row.subtitle}</p>}
            {discover && !row.subtitle && row.entry.summary && <p className="mt-0.5 truncate text-xs text-studio-legend @min-[780px]/studio:hidden">{row.entry.summary}</p>}
            {row.cleanup && <p className="mt-1 text-xs leading-5 text-warning [overflow-wrap:anywhere]">{row.cleanup}</p>}
            {typeof row.entry.details['bundled_error'] === 'string' && row.entry.details['bundled_error'] && <p className="mt-1 text-xs leading-5 text-warning [overflow-wrap:anywhere]" role="alert">{row.entry.details['bundled_error']}</p>}
          </div>
          {!discover && <span className="hidden truncate text-[13px] text-studio-legend @min-[820px]/results:block" title={row.categories.join(' / ')}>{row.categories.join(' / ')}</span>}
          <div className={`pointer-events-none relative flex shrink-0 flex-col gap-1 ${discover ? 'items-end' : 'items-start'}`}>
            {discover && row.label === '未安装' && row.install && !row.blocked && !row.attention
              ? <span className="sr-only">{row.label}</span>
              : <RowStatus label={row.label} attention={row.attention} update={row.update} />}
          </div>
          <div data-marketplace-card-actions aria-label={`${row.entry.name} 操作`} className={`relative flex shrink-0 items-center justify-end gap-3 text-[13px] font-medium @max-[540px]/results:ml-auto [&_button]:focus-visible:outline-2 [&_button]:focus-visible:outline-ring ${discover ? '' : '@min-[820px]/results:grid @min-[820px]/results:grid-cols-[88px_84px]'}`}>
            {!discover && <div className="flex justify-center">{row.toggle || <span className="text-studio-legend">—</span>}</div>}
            {row.issue ? <Button type="button" variant="ghost" size="sm" aria-label={`${row.issue.title} · ${row.entry.name}`} className="min-h-8 min-w-16 rounded-md bg-studio-action-soft px-2 hover:bg-studio-selected" disabled={market.action.pending} onClick={() => { setSelection(row.key); row.issue?.open(); }}>{row.issue.title}</Button>
              : row.install ? <Button type="button" size="sm" key="install" data-entry-action="install" data-feedback="press" className="min-h-8 min-w-16 rounded-md bg-studio-black px-3 text-studio-white hover:bg-studio-black/90 disabled:opacity-50" title={row.blocked ?? undefined}
                aria-label={row.installed ? `更新 ${row.entry.name} 至 v${row.entry.version}` : undefined}
                disabled={!!row.blocked || market.action.pending || !market.directoryKnown} onClick={event => onOpen(row.entry, 'install', event.currentTarget)}>{row.installed ? '更新' : '安装'}</Button>
              : <Button type="button" variant="ghost" size="sm" key="manage" data-entry-action="manage" data-feedback="press" className="inline-flex min-h-8 min-w-16 items-center justify-center gap-1 rounded-md hover:bg-background" aria-label={row.installed ? `管理 ${row.entry.name}` : `${row.entry.name} 详情入口`} onClick={event => onOpen(row.entry, row.installed ? 'manage' : 'detail', event.currentTarget)}>{row.installed ? '管理' : '详情'}<ChevronRight className="size-3.5" aria-hidden /></Button>}
          </div>
        </article>)}
      </div>
    </div>
    {discover && <aside key={current.key} data-feedback="panel" aria-label="当前资源" className="@container/summary flex min-h-0 min-w-0 flex-col border-l pl-5 [overflow-wrap:anywhere] @max-[780px]/studio:hidden">
      <div className="min-h-0 overflow-y-auto overscroll-contain pt-3 [scrollbar-width:thin] @max-[285px]/summary:pr-1">
        <Cover entry={entry} label={current.label} attention={current.attention} />
        <VersionSummary local={market.directoryKnown ? installed?.version : undefined} market={entry.version} update={current.update} />
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-3 py-4 text-[13px] @max-[285px]/summary:gap-x-2 @max-[285px]/summary:text-xs [&_dd]:text-right [&_dd]:font-medium [&_dt]:text-studio-legend">
          {current.categories.length > 0 && <><dt>分类</dt><dd>{current.categories.join(' / ')}</dd></>}
          {(entry.platforms.length > 0 || entry.architectures.length > 0) && <><dt>运行环境</dt><dd>{[...entry.platforms.map(platformName), ...entry.architectures].join(' · ')}</dd></>}
          <dt>生效方式</dt><dd>{restartLabels[entry.restart_policy]}</dd>
          {(entry.sourceName || entry.source) && <><dt>来源</dt><dd className="select-text">{entry.sourceName || entry.source}</dd></>}
        </dl>
        {installed && dependencyTarget(entry) && !issue && entry.details['bundled'] !== true && <Button type="button" variant="ghost" size="sm" disabled={market.action.pending} onClick={() => onDependencies(entry)} className="mb-1 inline-flex min-h-8 items-center gap-1.5 text-[13px] font-semibold underline-offset-4 hover:underline">管理依赖<ArrowRight aria-hidden className="size-4" /></Button>}
        {current.cleanup && <p className="mb-2 text-sm text-warning">{current.cleanup}</p>}
        {install && blocked && <p className="mb-2 text-sm">{blocked}</p>}
        {windowsInstaller(entry) && <div className="mb-3 border-t pt-3 text-sm">
          <Button type="button" variant="ghost" size="sm" className="font-semibold hover:underline" onClick={() => market.installer(entry)}>下载 Windows 安装器 ↓</Button>
          <p className="mt-1 text-xs leading-5 text-studio-legend">需 Node.js 22.18+。停止旧服务后双击 .cmd，在同目录安装并启动。保留原配置和插件数据。</p>
        </div>}
      </div>
      <div className="flex shrink-0 py-3 text-sm font-semibold [&_button]:min-h-10 [&_button]:transition-colors">
        <Button type="button" size="sm" className={`${studioSegment} h-auto min-w-0 flex-1 whitespace-normal bg-studio-black py-2 pr-5 pl-3 text-studio-white enabled:hover:bg-studio-black/90 disabled:opacity-50`} disabled={market.action.pending || (!issue && install && (!!blocked || !market.directoryKnown)) || (entry.kind !== 'plugin' && !entry.resource_id)}
          onClick={event => issue ? issue.open() : entry.kind !== 'plugin' ? market.download(entry) : onOpen(entry, install ? 'install' : 'manage', event.currentTarget)}>
          {issue ? issue.title : entry.kind !== 'plugin' ? windowsInstaller(entry) ? '下载原始包' : '下载' : install ? `${installed ? '更新至' : '安装'} ${entry.version}` : '管理插件'}
        </Button>
        <Button type="button" variant="ghost" size="sm" className={`${studioSegment} inline-flex min-w-24 shrink-0 items-center justify-center gap-1.5 bg-studio-action-soft pr-3 pl-5 hover:bg-studio-selected`} aria-label={`展开 ${entry.name} 详情`} onClick={event => onOpen(entry, 'detail', event.currentTarget)}>详情<ArrowUpRight aria-hidden className="size-4" /></Button>
      </div>
    </aside>}
  </div>;
}
