import { createRef, useEffect, useState } from 'react';
import type { RefObject } from 'react';
import type { MarketplaceServices } from './services.ts';
import { isReleaseEntry, installationRequiresRecovery } from './installations.ts';
import type {
  MarketplaceEntry,
  MarketplaceQuery,
} from '../model/index.ts';
import { ActionFeedback } from './hooks.ts';
import { entryConfigurationTargets, installedEntry } from './presentation.ts';
import { useMarketplace } from './use-marketplace.ts';
import { dependencyTarget } from './components/PluginDependencies/target.ts';
import { marketplaceQuery } from './query.ts';
import { localImportDebugUnavailableReason, openImportedPluginDebugger } from './local-import/debugger.ts';
import { MarketplaceStudio } from './studio/index.tsx';
import { StudioInspector } from './studio/inspector.tsx';
import { BatchActivity, StudioActivity, StudioEnabledActivity } from './studio/activity.tsx';
import { MarketplaceOperations, type StudioOperation } from './studio/operations.tsx';
import { installedIdentity } from './studio/installed-catalogue.ts';
import { MigrationWorkspace, useMigrationWorkspace } from './migration/workspace.tsx';

export function MarketplacePage({
  services,
  active = true,
}: {
  services: MarketplaceServices;
  active?: boolean;
}) {
  const [tab, setTab] = useState('discover');
  const baseMarket = useMarketplace(services, active, tab === 'installed', true);
  const migration = useMigrationWorkspace(services, active);
  const [studioOperation, setStudioOperation] = useState<StudioOperation>(null);
  const market = {
    ...baseMarket,
    setInstallationEnabled(id: string, revision: string, enabled: boolean, confirmed = false) {
      if (enabled || confirmed) return baseMarket.setInstallationEnabled(id, revision, enabled);
      const entry = baseMarket.installedEntries.find(item => item.entry.id === id && isReleaseEntry(item.entry))?.entry;
      if (entry) setStudioOperation({ kind: 'removal', entry, id, revision, pluginKind: 'release', removable: false });
    },
  };
  const [selected, setSelected] = useState<MarketplaceEntry | null>(null);
  const [detailOrigin, setDetailOrigin] = useState<{
    readonly key: string;
    readonly kind: 'detail' | 'install' | 'feature' | 'preview' | 'manage';
    readonly triggerKind: 'detail' | 'install' | 'feature' | 'preview' | 'manage';
    readonly target: RefObject<HTMLButtonElement | null>;
    readonly fallback: RefObject<HTMLButtonElement | null>;
    readonly installedVersion: string | null;
    readonly installationRevision: string | null;
  } | null>(null);
  const [destination, setDestination] = useState<{ id: string; kind: 'dependencies' | 'config' | 'manage'; hash: string } | null>(null);
  const [missingEntry, setMissingEntry] = useState('');
  useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    const follow = () => {
      const hash = window.location.hash;
      const [path, query] = hash.split('?');
      const params = new URLSearchParams(query);
      const id = path === '#/marketplace' && (params.get('dependencies') || params.get('configure') || params.get('manage'));
      setMissingEntry('');
      if (!id) { setDestination(null); return; }
      setTab('installed');
      setDestination({ id, kind: params.get('dependencies') ? 'dependencies' : params.get('configure') ? 'config' : 'manage', hash });
    };
    follow();
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, [active]);

  const openEntryDetail = (entry: MarketplaceEntry, kind: 'detail' | 'install' | 'feature' | 'preview' | 'manage', button: HTMLButtonElement | null) => {
    const key = tab === 'installed' ? installedIdentity(entry) : `${entry.source}:${entry.id}:${entry.version}`;
    if (button && selected && (tab === 'installed' ? installedIdentity(selected) === key : `${selected.source}:${selected.id}:${selected.version}` === key) && detailOrigin?.kind === kind) { setSelected(null); return; }
    const target = createRef<HTMLButtonElement>();
    target.current = button;
    const fallback = kind === 'detail' ? target : createRef<HTMLButtonElement>();
    if (fallback !== target) fallback.current = button?.closest('article[data-studio-card]')?.querySelector<HTMLButtonElement>('[data-resource-title]') ?? null;
    const current = entry.details['bundled'] === true ? { version: entry.version } : installedEntry(entry, market.packages, market.installations);
    const installation = isReleaseEntry(entry) ? market.installations.find((item) => item.id === entry.id) : undefined;
    setDetailOrigin({ key, kind, triggerKind: kind, target, fallback, installedVersion: current?.version ?? null, installationRevision: installation?.revision ?? null });
    setSelected(entry);
  };
  useEffect(() => {
    if (!active || !destination || window.location.hash !== destination.hash || tab !== 'installed' ||
      !market.directoryKnown || market.directoryPending || studioOperation) return;
    const { id, kind } = destination;
    const release = market.installations.find(item => item.id === id)
      ?? market.installations.find(item => item.components.some(component => component.kind === 'server' && component.id === id));
    const entry = release
      ? market.installedEntries.find(item => item.entry.id === release.id && isReleaseEntry(item.entry))?.entry
      : market.installedEntries.find(item => item.entry.id === id && dependencyTarget(item.entry)?.kind === 'server')?.entry;
    setDestination(null);
    window.history.replaceState(window.history.state, '', '#/marketplace');
    if (!entry) { setMissingEntry(id); return; }
    if (kind === 'manage' || installationRequiresRecovery(release) ||
      (kind === 'config' && !entryConfigurationTargets(entry, market.installations).length)) {
      openEntryDetail(entry, 'manage', null);
      return;
    }
    setSelected(null);
    setStudioOperation({ kind, entry });
  }, [active, destination, tab, market, studioOperation]);
  function renderDetail(inspected: MarketplaceEntry | null = selected) {
    const installation = inspected && isReleaseEntry(inspected) ? market.installations.find((item) => item.id === inspected.id) : undefined;
    const item = inspected ? market.installedEntries.find((candidate) => installedIdentity(candidate.entry) === installedIdentity(inspected)) : undefined;
    const bundled = inspected?.details['bundled'] === true;
    const enabledKey = inspected ? installedIdentity(inspected) : '';
    const enabled = market.enabledOperations.get(enabledKey);
    const installed = item?.installed ?? (inspected ? installedEntry(inspected, market.packages, market.installations) : undefined);
    const configurationAvailable = !!inspected && !bundled && entryConfigurationTargets(inspected, market.installations).length > 0;
    return <StudioInspector services={services}
      activity={<StudioActivity action={market.action} progress={market.installationProgress} />}
      initialPanel={detailOrigin?.kind === 'install' ? 'update' : 'overview'}
      entry={active ? inspected : null}
      classificationEditor={tab === 'discover' && inspected?.kind === 'plugin' && market.classificationOptions && inspected.source === services.marketplace.currentUrl() ? {
        options: market.classificationOptions,
        async save(value, signal) {
          const updated = await services.marketplace.editClassification(inspected, value, signal);
          signal.throwIfAborted();
          setSelected(updated);
          market.refresh();
        },
      } : undefined}
      visible={active}
      returnFocus={detailOrigin?.target}
      returnFocusFallback={detailOrigin?.fallback}
      installed={installed}
      installedVersionAtOpen={detailOrigin?.installedVersion ?? null}
      installationRevisionAtOpen={detailOrigin?.installationRevision ?? null}
      installation={installation}
      clientState={installation ? market.installationClients.find((value) => value.id === installation.id && value.revision === installation.revision) : undefined}
      browserStatus={installation ? market.installationBrowserStatus(installation) : undefined}
      bundledEnabled={inspected && bundled ? market.bundledEnabled(inspected.id) : undefined}
      enablePending={enabled?.phase === 'pending'}
      enableUnknown={enabled?.phase === 'unknown' || enabled?.phase !== 'pending' && !!(bundled || installation) && !market.enabledKnown}
      enableChecking={enabled?.checking ?? false}
      enablePrevious={enabled?.previous}
      onSetEnabled={inspected && bundled ? (value) => market.setBundledEnabled(inspected.id, value) : installation ? (value) => market.setInstallationEnabled(installation.id, installation.revision, value) : undefined}
      onCheckState={inspected && (bundled || installation) ? () => market.checkEnabledState(enabledKey) : undefined}
      onRetryBrowser={installation ? () => market.retryInstallationBrowser(installation.id, installation.revision) : undefined}
      configureAvailable={configurationAvailable}
      onSharedConfigs={inspected && (inspected.kind === 'config' ||
        (inspected.kind === 'plugin' && (installed || bundled || installation)))
        ? () => setStudioOperation({ kind: 'shared', entry: inspected }) : undefined}
      onConfigure={inspected && configurationAvailable ? () => {
        setStudioOperation({ kind: 'config', entry: inspected });
      } : undefined}
      removable={item?.removable ?? false}
      removeDisabled={item?.removeDisabled ?? false}
      onRemove={inspected && item && !bundled ? () => openRemoval(inspected, item.removable) : undefined}
      recoveryBlocked={inspected ? market.installations.some((item) => item.id === inspected.id && installationRequiresRecovery(item)) : false}
      cleanupWarning={inspected?.details['plugin_kind'] === 'server' && market.cleanupWarnings.includes(inspected.id)}
      busy={market.action.pending}
      onDebug={inspected && installedEntry(inspected, market.packages, market.installations) && !localImportDebugUnavailableReason(services)
        ? () => {
          const entry = inspected;
          if (!entry) return;
          const release = market.installations.find(item => item.id === entry.id && isReleaseEntry(entry));
          const kind = entry.details['plugin_kind'];
          const currentPackage = market.packages.find((item) => item.id === entry.id && item.kind === kind);
          const candidates = release ? release.components.map(item => ({ kind: item.kind, id: item.id, version: item.version }))
            : currentPackage ? [{ kind: currentPackage.kind, id: currentPackage.id, version: currentPackage.version }] : [];
          void market.action.run(async signal => {
            if (candidates.length === 0) throw new Error('该条目没有可选择的浏览器或服务器组件');
            await openImportedPluginDebugger(services, { candidates, installation: release ? { id: release.id, revision: release.revision } : null }, signal);
            setSelected(null);
          });
        } : undefined}
      onDependencies={inspected && installed && !bundled && dependencyTarget(inspected)
        ? () => { setStudioOperation({ kind: 'dependencies', entry: inspected }); } : undefined}
      onClose={() => {
        // 工作区恢复时发现目录会重新挂载，只找同一来源和版本的原入口。
        if (detailOrigin && !detailOrigin.target.current?.isConnected && !detailOrigin.fallback.current?.isConnected) {
          const rows = migration.listFocus.current?.querySelectorAll<HTMLElement>('[data-entry-key]');
          const row = Array.from(rows ?? []).find(node => node.dataset['entryKey'] === detailOrigin.key);
          const title = row?.querySelector<HTMLButtonElement>('[data-resource-title]') ?? null;
          detailOrigin.fallback.current = title;
          const selector = detailOrigin.triggerKind === 'preview' ? '[data-studio-cover] button'
            : detailOrigin.triggerKind === 'detail' ? '[data-resource-title]' : `[data-entry-action="${detailOrigin.triggerKind}"]`;
          detailOrigin.target.current = row?.querySelector<HTMLButtonElement>(selector) ?? null;
        }
        setSelected(null);
      }}
      onInstaller={() => { if (inspected) market.installer(inspected); }}
      onDownload={() => { if (inspected) market.download(inspected); }}
      onBeginInstall={() => {
        if (!inspected) return;
        setSelected(inspected);
        setDetailOrigin((origin) => origin ? { ...origin, kind: 'install', installedVersion: installed?.version ?? null, installationRevision: installation?.revision ?? null } : origin);
      }}
      onInstall={plan => { if (inspected) market.install(inspected, plan); }}
      onMigrate={inspected && isReleaseEntry(inspected) && !inspected.metadataIssues?.length && inspected.resource_id
        ? () => { migration.open(inspected, detailOrigin?.target, detailOrigin?.fallback); setSelected(null); } : undefined}
    />;
  }
  function openRemoval(entry: MarketplaceEntry, removable: boolean) {
    const installation = isReleaseEntry(entry) ? market.installations.find((item) => item.id === entry.id) : undefined;
    if (installation) { setStudioOperation({ kind: 'removal', entry, id: installation.id, pluginKind: 'release', revision: installation.revision, removable: true }); return; }
    const kind = entry.details['plugin_kind'];
    if (kind === 'server' || kind === 'browser') setStudioOperation({ kind: 'removal', entry, id: entry.id, pluginKind: kind, removable });
  }
  // 筛选只有一份来源：所有入口都从当前 query 派生，改完统一回到第一页。
  const patch = (next: Partial<MarketplaceQuery>) => {
    const value: Record<string, unknown> = { ...market.query, offset: 0, ...next };
    for (const key of Object.keys(value)) {
      if (value[key] === undefined || value[key] === '') delete value[key];
    }
    market.setQuery(marketplaceQuery(value));
  };
  const clear = (key: keyof MarketplaceQuery) => {
    const value: Record<string, unknown> = { ...market.query, offset: 0 };
    delete value[key];
    market.setQuery(marketplaceQuery(value));
  };
  const selectedEntry = selected && detailOrigin?.kind !== 'install'
    ? (tab === 'installed' ? market.installedEntries.map((item) => item.entry) : market.catalog.entries)
      .find((entry) => tab === 'installed' ? installedIdentity(entry) === installedIdentity(selected) : entry.id === selected.id && entry.source === selected.source) ?? selected
    : selected;

  if (migration.selected) return <div hidden={!active} className="h-full min-h-0 min-w-0">
    <MigrationWorkspace key={migration.selected.key} session={migration.selected} visible={active} onBack={migration.close} />
  </div>;

  return (
    <div className="@container/marketplace-page relative h-full min-h-0 min-w-0 w-full overflow-hidden" data-marketplace-experience="showcase">
    <section
      ref={migration.listFocus}
      tabIndex={-1}
      hidden={!active}
      className={`${active ? 'flex' : 'hidden'} @container/marketplace h-full min-h-0 min-w-0 w-full flex-1 flex-col text-[15px] overflow-hidden`}
      data-product-page="marketplace"
    >
      {missingEntry && <p role="status" className="flex items-center gap-3 px-studio-gutter pt-4 text-sm text-warning">
        <span className="min-w-0 wrap-anywhere">已安装目录中未找到 {missingEntry}</span>
        <button type="button" className="shrink-0 text-studio-black underline underline-offset-4" onClick={() => { setTab('discover'); setMissingEntry(''); }}>查看发现页</button>
        <button type="button" className="shrink-0 text-studio-black" onClick={() => setMissingEntry('')}>关闭</button>
      </p>}
      <MarketplaceStudio
        market={market}
        visible={active}
        tab={tab}
        onTabChange={setTab}
        onPatch={patch}
        onClear={clear}
        onImport={() => setStudioOperation({ kind: 'import' })}
        onUpload={() => setStudioOperation({ kind: 'upload' })}
        onResources={() => setStudioOperation({ kind: 'resources' })}
        onSharedConfigs={() => setStudioOperation({ kind: 'shared', entry: null })}
        onOpen={openEntryDetail}
        onDependencies={(entry) => setStudioOperation({ kind: 'dependencies', entry })}
        onConfigure={(entry) => setStudioOperation({ kind: 'config', entry })}
        inspection={selectedEntry ? renderDetail(selectedEntry) : null}
      />
      {market.batchLabel || market.batchResult ? <BatchActivity market={market} /> : <ActionFeedback {...market.action} />}
      <StudioEnabledActivity market={market} />
      {!selected && !studioOperation && !market.batchLabel && <StudioActivity action={market.action} progress={market.installationProgress} />}
      <MarketplaceOperations operation={studioOperation} services={services} market={baseMarket} visible={active} onClose={() => setStudioOperation(null)} />
    </section>
    </div>
  );
}
