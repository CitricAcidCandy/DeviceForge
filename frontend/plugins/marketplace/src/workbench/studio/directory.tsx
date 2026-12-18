import { windowsInstaller } from '../distribution.ts';
import { useState, type RefObject } from 'react';
import { ArrowRight, Package } from 'lucide-react';
import type { MarketplaceEntry } from '../../model/index.ts';
import type { useMarketplace } from '../use-marketplace.ts';
import { dependencyTarget } from '../components/PluginDependencies/target.ts';
import { installationRequiresRecovery, isLegacyCleanupWarning, isReleaseEntry } from '../installations.ts';
import { categoryLabels, entryConfigurationTargets, installBlock, kindLabels, pluginKind, restartLabels } from '../presentation.ts';
import { installedIdentity, type InstalledCatalogueEntry, type StudioRowState, type StudioStateInput } from './installed-catalogue.ts';
import { StudioToggle } from './toggle.tsx';
import { StudioPreview } from './preview.tsx';

export interface DirectoryActions {
  onOpen(entry: MarketplaceEntry, action: 'detail' | 'preview' | 'manage' | 'install', button: HTMLButtonElement): void;
  onDependencies(entry: MarketplaceEntry): void;
  onConfigure?: ((entry: MarketplaceEntry) => void) | undefined;
}

function Cover({ entry }: { entry: MarketplaceEntry }) {
  return <header className="mb-5 border-b border-studio-selected pb-5">
    <div className="mb-3 flex items-center gap-2 text-xs font-medium text-studio-legend">
      <Package className="size-4 shrink-0" aria-hidden />
      <span className="truncate">{entry.author || entry.sourceName}</span>
      <span className="ml-auto shrink-0">{kindLabels[entry.kind]}</span>
    </div>
    <h2 className="text-2xl leading-tight font-semibold tracking-tight">{entry.name}</h2>
    <p className="mt-1 font-mono text-xs text-studio-legend">{entry.id}</p>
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
    const label = !market.directoryKnown ? '待确认' : checking || state.attention ? state.label : state.update ? '可更新' : state.label || '未安装';
    const actionable = installed && !bundled && !recovery && !checking;
    const issue = actionable && installation?.status === 'dependencies_required' && dependencyTarget(entry)
      ? { title: '查看依赖', open: () => onDependencies(entry) }
      : actionable && installation?.status === 'configuration_required' && onConfigure && entryConfigurationTargets(entry, market.installations).length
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
    return { entry, key, installed, toggle, label, issue, cleanup, attention: state.attention, install, blocked };
  });
  const current = rows.find(row => row.key === selection) ?? rows[0];
  if (!current) return null;
  const { entry, installed, issue, install, blocked } = current;
  const kind = pluginKind(entry);
  const component = isReleaseEntry(entry) ? '完整发布' : kind === 'browser' ? '浏览器插件' : kind === 'server' ? '服务器插件' : kindLabels[entry.kind];
  return <div className="mx-auto grid min-h-0 w-full max-w-[1504px] flex-1 grid-cols-[minmax(0,710fr)_minmax(0,412fr)] gap-studio-gutter px-studio-gutter text-studio-black @max-[900px]/studio:gap-4 @max-[900px]/studio:px-studio-compact @max-[720px]/studio:flex @max-[720px]/studio:flex-col @max-[720px]/studio:overflow-auto">
    <div ref={viewport} data-marketplace-scroll className="min-h-0 overflow-y-auto overscroll-contain @max-[720px]/studio:min-h-60">
      <div data-marketplace-catalogue data-catalogue-layout={discover ? 'discover' : 'installed'}>
        {rows.map(row => <article key={row.key} data-studio-card data-current={row === current}
          className="flex min-h-20 items-center gap-4 border-b border-l-4 border-b-studio-selected border-l-transparent px-4 transition-colors duration-[120ms] hover:bg-studio-action-soft data-[current=true]:border-l-studio-black data-[current=true]:bg-studio-selected motion-reduce:transition-none @max-[980px]/studio:gap-2 @max-[980px]/studio:px-2">
          <StudioPreview entry={row.entry} compact onOpen={button => onOpen(row.entry, 'preview', button)} />
          <button type="button" aria-pressed={row === current} aria-label={`选择 ${row.entry.name}`} className="min-w-0 flex-1 py-3 text-left" onClick={() => setSelection(row.key)}>
            <span className="block truncate text-lg font-semibold" data-resource-title>{row.entry.name}</span>
            <span className="block truncate text-studio-note text-studio-legend @max-[480px]/studio:hidden">{row.cleanup || (row.entry.details['bundled'] ? row.entry.id : row.entry.summary || row.entry.id)}</span>
            {typeof row.entry.details['bundled_error'] === 'string' && row.entry.details['bundled_error'] && <span className="block truncate text-xs text-warning" role="alert">{row.entry.details['bundled_error']}</span>}
            <span className={`block text-studio-note @min-[480px]/studio:hidden ${row.attention ? 'text-warning' : 'text-studio-legend'}`}>{row.label}</span>
          </button>
          <span className={`shrink-0 text-studio-note @max-[480px]/studio:hidden ${row.attention ? 'text-warning' : 'text-studio-legend'}`}>{row.label}</span>
          {row.toggle}
          <div className="flex min-w-16 justify-end text-sm font-semibold [&_button]:min-h-9 [&_button]:rounded-lg [&_button]:focus-visible:outline-2 [&_button]:focus-visible:outline-ring">
            {row.issue ? <button type="button" aria-label={`${row.issue.title} · ${row.entry.name}`} disabled={market.action.pending} onClick={() => { setSelection(row.key); row.issue?.open(); }}>{row.issue.title}</button>
              : row.install && !row.installed ? <button type="button" className="bg-studio-action-soft px-3 py-2 disabled:opacity-50" title={row.blocked ?? undefined} disabled={!!row.blocked || market.action.pending || !market.directoryKnown} onClick={event => onOpen(row.entry, 'install', event.currentTarget)}>安装</button>
              : <button type="button" aria-label={row.installed ? `管理 ${row.entry.name}` : `${row.entry.name} 详情入口`} onClick={event => onOpen(row.entry, row.installed ? 'manage' : 'detail', event.currentTarget)}>{row.installed ? '管理' : '详情'} →</button>}
          </div>
        </article>)}
      </div>
    </div>
    <aside key={current.key} aria-label="当前资源" className="min-w-0 overflow-y-auto border-l border-studio-selected pl-6 pt-3 [overflow-wrap:anywhere] @max-[720px]/studio:border-l-0 @max-[720px]/studio:pl-0 @max-[720px]/studio:shrink-0">
      <Cover entry={entry} />
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-xl bg-studio-action-soft px-4 py-3 text-sm">
        {['已安装', '市场版本'].map((title, index) => <div key={title} className={index ? 'col-start-3 row-start-1' : ''}>{title}
          <strong className="mt-1 block font-mono text-[clamp(16px,1.6cqw,22px)]">{index ? discover || (entry.source && !entry.details['bundled']) ? entry.version : '—' : installed?.version ?? '—'}</strong>
        </div>)}
        <ArrowRight className="col-start-2 row-start-1" aria-hidden />
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 py-4 text-sm [&_dd]:text-right [&_dd]:font-medium [&_dt]:text-studio-legend">
        {current.attention && <><dt>当前状态</dt><dd className="text-warning">{current.label}</dd></>}
        <dt>来源</dt><dd>{entry.sourceName || entry.source}</dd>
        {!!entry.platforms.length && <><dt>运行环境</dt><dd>{[...entry.platforms, ...entry.architectures].join(' · ')}</dd></>}
        <dt>用途分类</dt><dd>{entry.categories.map(value => categoryLabels[value] ?? value).join(' / ') || '—'}</dd>
        <dt>组件类型</dt><dd>{component}</dd><dt>更新影响</dt><dd>{restartLabels[entry.restart_policy]}</dd>
      </dl>
      {installed && dependencyTarget(entry) && !issue && entry.details['bundled'] !== true && <button type="button" disabled={market.action.pending} onClick={() => onDependencies(entry)} className="mb-3 text-sm font-semibold underline-offset-4 hover:underline">管理依赖 →</button>}
      {current.cleanup && <p className="mb-2 text-sm text-warning">{current.cleanup}</p>}
      {install && blocked && <p className="mb-2 text-sm">{blocked}</p>}
      {windowsInstaller(entry) && <div className="mb-3 rounded-lg bg-studio-action-soft p-3 text-sm">
        <button type="button" className="font-semibold hover:underline" onClick={() => market.installer(entry)}>下载 Windows 安装器 ↓</button>
        <p className="mt-1 text-xs leading-5 text-studio-legend">需 Node.js 22.18+。停止旧服务后双击 .cmd，在同目录安装并启动。保留原配置和插件数据。</p>
      </div>}
      <div className="sticky bottom-0 flex gap-2 border-t bg-card py-3 [&_button]:min-h-11 [&_button]:rounded-lg [&_button]:px-3">
        <button type="button" className="flex-1 bg-studio-black font-semibold text-studio-white disabled:opacity-50" disabled={market.action.pending || (!issue && install && (!!blocked || !market.directoryKnown)) || (entry.kind !== 'plugin' && !entry.resource_id)}
          onClick={event => issue ? issue.open() : entry.kind !== 'plugin' ? market.download(entry) : onOpen(entry, install ? 'install' : 'manage', event.currentTarget)}>
          {issue ? issue.title : entry.kind !== 'plugin' ? windowsInstaller(entry) ? '下载原始包' : '下载' : install ? `${installed ? '更新至' : '安装'} ${entry.version}` : '管理插件'}
        </button>
        <button type="button" className="bg-studio-action-soft" aria-label={`查看 ${entry.name} 详情`} onClick={event => onOpen(entry, 'detail', event.currentTarget)}>详情 →</button>
      </div>
    </aside>
  </div>;
}
