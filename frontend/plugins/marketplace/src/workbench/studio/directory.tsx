import { windowsInstaller } from '../distribution.ts';
import { useState, type RefObject } from 'react';
import { ArrowUpCircle, ChevronRight, CircleAlert } from 'lucide-react';
import type { MarketplaceEntry } from '../../model/index.ts';
import type { useMarketplace } from '../use-marketplace.ts';
import { dependencyTarget } from '../components/PluginDependencies/target.ts';
import { installationRequiresRecovery, isLegacyCleanupWarning, isReleaseEntry } from '../installations.ts';
import { entryConfigurationTargets, installBlock, restartLabels } from '../presentation.ts';
import { catalogueCategories, componentLabel, installedIdentity, type InstalledCatalogueEntry, type StudioRowState, type StudioStateInput } from './installed-catalogue.ts';
import { platformName } from './identity.ts';
import { StudioToggle } from './toggle.tsx';
import { StudioPreview } from './preview.tsx';

export interface DirectoryActions {
  onOpen(entry: MarketplaceEntry, action: 'detail' | 'preview' | 'manage' | 'install', button: HTMLButtonElement): void;
  onDependencies(entry: MarketplaceEntry): void;
  onConfigure?: ((entry: MarketplaceEntry) => void) | undefined;
}

function Cover({ entry }: { entry: MarketplaceEntry }) {
  return <header className="border-b pb-4">
    <p className="mb-2 text-xs text-studio-legend">{[componentLabel(entry), entry.author].filter(Boolean).join(' · ')}</p>
    <h2 className="text-xl leading-tight font-semibold tracking-tight">{entry.name}</h2>
    <p className="mt-1 select-text font-mono text-xs text-studio-legend">{entry.id}</p>
    {(entry.summary || entry.description) && <p className="mt-3 line-clamp-4 text-sm leading-6">{entry.summary || entry.description}</p>}
  </header>;
}

export function Directory({ viewport, market, discover, installedPage, stateFor, onOpen, onDependencies, onConfigure }: DirectoryActions & {
  viewport: RefObject<HTMLDivElement | null>;
  market: ReturnType<typeof useMarketplace>; discover: boolean; installedPage: readonly InstalledCatalogueEntry[];
  stateFor(item: Pick<StudioStateInput, 'entry' | 'installed'>): StudioRowState;
}) {
  const [selection, setSelection] = useState('');
  const local = new Map(market.installedEntries.map(item => [installedIdentity(item.entry), item.installed]));
  const rows = (discover ? market.catalog.entries : installedPage.map(item => item.entry)).map(entry => {
    const identity = installedIdentity(entry);
    const key = discover ? `${entry.source}:${identity}:${entry.version}` : identity;
    const installation = isReleaseEntry(entry) ? market.installations.find(item => item.id === entry.id) : undefined;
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
    const subtitle = discover ? entry.summary || entry.id : entry.id;
    return { entry, key, installed, toggle, label, issue, cleanup, attention: state.attention, install, update, blocked, subtitle, categories };
  });
  const current = rows.find(row => row.key === selection) ?? rows[0];
  if (!current) return null;
  const { entry, installed, issue, install, blocked } = current;
  const marketVersion = discover || entry.source && !entry.details['bundled'] ? entry.version : null;
  const columns = 'grid-cols-[32px_minmax(0,1.55fr)_minmax(0,1fr)_minmax(0,1.25fr)_minmax(108px,1fr)_184px]';
  const table = '@min-[820px]/results:grid @min-[820px]/results:gap-4 ' + columns;
  return <div className={`mx-auto grid min-h-0 w-full max-w-[1504px] flex-1 gap-6 px-8 text-studio-black @max-[940px]/studio:gap-4 @max-[800px]/studio:px-5 ${discover ? 'grid-cols-[minmax(0,1fr)_minmax(272px,32%)] @max-[780px]/studio:grid-cols-1' : 'grid-cols-1'}`}>
    <div ref={viewport} data-marketplace-scroll className="@container/results min-h-0 overflow-y-auto overscroll-contain border-t [scrollbar-width:thin]">
      <div data-marketplace-catalogue data-catalogue-layout={discover ? 'discover' : 'installed'}>
        {!discover && <div aria-hidden className={`sticky top-0 z-10 hidden h-10 items-center border-b bg-background px-3 text-xs text-studio-legend ${table}`}>
          <span /><span>插件</span><span>分类</span><span>版本</span><span>状态</span>
          <div className="grid grid-cols-[88px_84px] gap-3 text-center"><span>启用</span><span>操作</span></div>
        </div>}
        {rows.map(row => <article key={row.key} data-studio-card data-current={discover && row === current}
          className={`relative flex min-h-[62px] items-center gap-3 border-b px-3 py-2 transition-colors hover:bg-studio-action-soft data-[current=true]:bg-studio-selected motion-reduce:transition-none @max-[540px]/results:flex-wrap @max-[540px]/results:gap-2 @max-[540px]/results:px-2 ${discover ? 'border-l-[3px] border-l-transparent data-[current=true]:border-l-studio-black' : table}`}>
          {discover && <button type="button" aria-pressed={row === current} aria-label={`选择 ${row.entry.name}`}
            className="absolute inset-0 cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring @max-[780px]/studio:hidden"
            onClick={() => setSelection(row.key)} />}
          <StudioPreview entry={row.entry} compact className="size-8 rounded-md bg-transparent text-studio-black" onOpen={button => onOpen(row.entry, 'preview', button)} />
          <div className="pointer-events-none relative min-w-0 flex-1 @max-[540px]/results:basis-[calc(100%-56px)]">
            <button type="button" data-resource-title aria-label={`查看 ${row.entry.name} 详情`} onClick={event => onOpen(row.entry, 'detail', event.currentTarget)}
              className="pointer-events-auto block max-w-full truncate text-left text-[15px] font-semibold hover:underline focus-visible:outline-ring">{row.entry.name}</button>
            <p className={`mt-0.5 truncate text-xs text-studio-legend ${discover ? '' : '@max-[820px]/results:hidden'}`}>{row.subtitle}</p>
            {!discover && <p className="mt-0.5 truncate text-xs text-studio-legend @min-[820px]/results:hidden">
              {row.installed?.version}{row.update && ` → ${row.entry.version}`} · {row.categories.join(' / ')}
            </p>}
            {row.cleanup && <p className="mt-1 truncate text-xs text-warning">{row.cleanup}</p>}
            {typeof row.entry.details['bundled_error'] === 'string' && row.entry.details['bundled_error'] && <p className="mt-1 truncate text-xs text-warning" role="alert">{row.entry.details['bundled_error']}</p>}
          </div>
          {!discover && <>
            <span className="hidden truncate text-[13px] text-studio-legend @min-[820px]/results:block" title={row.categories.join(' / ')}>{row.categories.join(' / ')}</span>
            <span className="hidden text-[13px] tabular-nums text-studio-legend [overflow-wrap:anywhere] @min-[820px]/results:block">{row.installed?.version}{row.update && <span className="font-medium text-studio-black"> → {row.entry.version}</span>}</span>
          </>}
          <div className={`pointer-events-none relative flex shrink-0 flex-col gap-0.5 text-[13px] ${discover ? 'items-end' : 'items-start'}`}>
            {(row.attention || !row.update) && <span className={row.attention ? 'inline-flex items-center gap-1 font-medium text-[color-mix(in_srgb,var(--warning)_60%,var(--foreground))]' : 'text-studio-legend'}>
              {row.attention && <CircleAlert aria-hidden className="size-3.5" />}{row.label}
            </span>}
            {row.update && <span className="inline-flex items-center gap-1 font-medium text-studio-black"><ArrowUpCircle aria-hidden className="size-3.5" />可更新</span>}
          </div>
          <div data-marketplace-card-actions aria-label={`${row.entry.name} 操作`} className={`relative flex shrink-0 items-center justify-end gap-3 text-[13px] font-medium @max-[540px]/results:ml-auto [&_button]:focus-visible:outline-2 [&_button]:focus-visible:outline-ring ${discover ? '' : '@min-[820px]/results:grid @min-[820px]/results:grid-cols-[88px_84px]'}`}>
            {!discover && <div className="flex justify-center">{row.toggle || <span className="text-studio-legend">—</span>}</div>}
            {row.issue ? <button type="button" aria-label={`${row.issue.title} · ${row.entry.name}`} className="min-h-8 min-w-16 rounded-md bg-studio-action-soft px-2 hover:bg-studio-selected" disabled={market.action.pending} onClick={() => { setSelection(row.key); row.issue?.open(); }}>{row.issue.title}</button>
              : row.install ? <button type="button" key="install" className="min-h-8 min-w-16 rounded-md bg-studio-black px-3 text-studio-white disabled:opacity-50" title={row.blocked ?? undefined}
                aria-label={row.installed ? `更新 ${row.entry.name} 至 v${row.entry.version}` : undefined}
                disabled={!!row.blocked || market.action.pending || !market.directoryKnown} onClick={event => onOpen(row.entry, 'install', event.currentTarget)}>{row.installed ? '更新' : '安装'}</button>
              : <button type="button" key="manage" className="inline-flex min-h-8 min-w-16 items-center justify-center gap-1 rounded-md hover:bg-background" aria-label={row.installed ? `管理 ${row.entry.name}` : `${row.entry.name} 详情入口`} onClick={event => onOpen(row.entry, row.installed ? 'manage' : 'detail', event.currentTarget)}>{row.installed ? '管理' : '详情'}<ChevronRight className="size-3.5" aria-hidden /></button>}
          </div>
        </article>)}
      </div>
    </div>
    {discover && <aside key={current.key} aria-label="当前资源" className="min-w-0 overflow-y-auto border-l pl-5 pt-2 [overflow-wrap:anywhere] [scrollbar-width:thin] @max-[780px]/studio:hidden">
      <Cover entry={entry} />
      <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2.5 py-4 text-[13px] [&_dd]:text-right [&_dd]:font-medium [&_dt]:text-studio-legend">
        {current.label && <><dt>当前状态</dt><dd className={current.attention ? 'text-warning' : ''}>{current.label}</dd></>}
        {installed && <><dt>已安装</dt><dd className="font-mono">v{installed.version}</dd></>}
        {marketVersion && <><dt>市场版本</dt><dd className={current.update ? 'text-studio-black' : ''}>{current.update && '可更新 · '}<span className="font-mono">v{marketVersion}</span></dd></>}
        <dt>用途分类</dt><dd>{catalogueCategories(entry).join(' / ')}</dd>
        <dt>来源</dt><dd>{entry.sourceName || entry.source}</dd>
        {!!entry.platforms.length && <><dt>运行环境</dt><dd>{[...entry.platforms.map(platformName), ...entry.architectures].join(' · ')}</dd></>}
        <dt>应用方式</dt><dd>{restartLabels[entry.restart_policy]}</dd>
      </dl>
      {installed && dependencyTarget(entry) && !issue && entry.details['bundled'] !== true && <button type="button" disabled={market.action.pending} onClick={() => onDependencies(entry)} className="mb-3 text-sm font-semibold underline-offset-4 hover:underline">管理依赖 →</button>}
      {current.cleanup && <p className="mb-2 text-sm text-warning">{current.cleanup}</p>}
      {install && blocked && <p className="mb-2 text-sm">{blocked}</p>}
      {windowsInstaller(entry) && <div className="mb-3 border-t pt-3 text-sm">
        <button type="button" className="font-semibold hover:underline" onClick={() => market.installer(entry)}>下载 Windows 安装器 ↓</button>
        <p className="mt-1 text-xs leading-5 text-studio-legend">需 Node.js 22.18+。停止旧服务后双击 .cmd，在同目录安装并启动。保留原配置和插件数据。</p>
      </div>}
      <div className="sticky bottom-0 flex gap-2 border-t bg-card py-3 [&_button]:min-h-9 [&_button]:rounded-md [&_button]:px-3">
        <button type="button" className="flex-1 bg-studio-black font-semibold text-studio-white disabled:opacity-50" disabled={market.action.pending || (!issue && install && (!!blocked || !market.directoryKnown)) || (entry.kind !== 'plugin' && !entry.resource_id)}
          onClick={event => issue ? issue.open() : entry.kind !== 'plugin' ? market.download(entry) : onOpen(entry, install ? 'install' : 'manage', event.currentTarget)}>
          {issue ? issue.title : entry.kind !== 'plugin' ? windowsInstaller(entry) ? '下载原始包' : '下载' : install ? `${installed ? '更新至' : '安装'} ${entry.version}` : '管理插件'}
        </button>
        <button type="button" className="bg-studio-action-soft" aria-label={`展开 ${entry.name} 详情`} onClick={event => onOpen(entry, 'detail', event.currentTarget)}>详情 →</button>
      </div>
    </aside>}
  </div>;
}
