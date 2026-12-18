import { createRef, useEffect, useState } from 'react';
import type { RefObject } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  FolderInput,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import {
  Button,
  DialogShell,
  Input,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  JsonResult,
} from './ui.tsx';
import type { MarketplaceServices } from './services.ts';
import { marketplaceCategories } from '../model/index.ts';
import { isReleaseEntry, installationRequiresRecovery } from './installations.ts';
import type {
  MarketplaceEntry,
  MarketplaceKind,
  MarketplaceQuery,
} from '../model/index.ts';
import type { PackageInfo } from './api/index.ts';
import { ActionFeedback } from './hooks.ts';
import { categoryLabels, entryConfigurationTargets, installedEntry } from './presentation.ts';
import { useMarketplace } from './use-marketplace.ts';
import { MarketplaceAdvancedFilters } from './components/MarketplaceFilters/index.tsx';
import { MarketplaceCard } from './components/MarketplaceCard/index.tsx';
import { SlotAudit } from './components/SlotAudit/index.tsx';
import { MarketplaceDetail } from './components/MarketplaceDetail/index.tsx';
import { MarketplaceConfiguration } from './components/MarketplaceConfiguration/index.tsx';
import { MarketplaceUploadDialog } from './components/MarketplaceUploadDialog/index.tsx';
import { LocalImportDialog } from './components/LocalImportDialog/index.tsx';
import { InstallationProgress } from './components/InstallationProgress/index.tsx';
import { PluginDependencies } from './components/PluginDependencies/index.tsx';
import { dependencyTarget } from './components/PluginDependencies/target.ts';
import { marketplaceQuery } from './query.ts';
import { localImportDebugUnavailableReason, openImportedPluginDebugger } from './local-import/debugger.ts';
import { MarketplaceStudio } from './studio/index.tsx';
import { StudioCard } from './studio/card.tsx';
import { StudioInspector } from './studio/inspector.tsx';
import { StudioActivity, StudioEnabledActivity } from './studio/activity.tsx';
import { MarketplaceOperations, type StudioOperation } from './studio/operations.tsx';
import type { MarketplaceExperienceKind } from './experience-preference.ts';
import { installedIdentity } from './studio/installed-catalogue.ts';
import { MigrationWorkspace, useMigrationWorkspace } from './migration/workspace.tsx';

const kindNav: readonly { value: MarketplaceKind | undefined; label: string }[] = [
  { value: undefined, label: '全部条目' },
  { value: 'plugin', label: '插件' },
  { value: 'tool', label: '工具' },
  { value: 'config', label: '配置' },
  { value: 'distribution', label: '分发包' },
];

const appliesNav = [
  { value: 'deviceforge', label: 'DeviceForge' },
  { value: 'universal', label: '通用' },
];

const navItem =
  'flex h-7 items-center rounded-md px-2 text-left text-[13px] text-[color:var(--text-body)] hover:bg-[color:var(--surface-hover)] data-[current=true]:bg-[color:var(--card)] data-[current=true]:font-medium data-[current=true]:text-[color:var(--text-strong)] data-[current=true]:ring-1 data-[current=true]:ring-[color:var(--hairline)]';
const chipItem =
  'h-6 rounded-md px-2 text-[12px] text-[color:var(--text-muted)] data-[current=true]:bg-[color:var(--accent)] data-[current=true]:text-[color:var(--primary)]';

export function MarketplacePage({
  services,
  active = true,
  appearance = 'classic',
  onAppearanceChange,
}: {
  services: MarketplaceServices;
  active?: boolean;
  appearance?: MarketplaceExperienceKind;
  onAppearanceChange?(value: MarketplaceExperienceKind): void;
}) {
  const [tab, setTab] = useState('discover');
  const market = useMarketplace(services, active, tab === 'installed', appearance === 'showcase');
  const migration = useMigrationWorkspace(services, active);
  const [upload, setUpload] = useState(false);
  const [localImport, setLocalImport] = useState(false);
  const [resources, setResources] = useState(false);
  const [filters, setFilters] = useState(false);
  const [studioOperation, setStudioOperation] = useState<StudioOperation>(null);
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
  const [configuration, setConfiguration] = useState<MarketplaceEntry | null>(null);
  const [dependencies, setDependencies] = useState<MarketplaceEntry | null>(null);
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
  const [removal, setRemoval] = useState<
    { id: string; kind: 'server' | 'browser'; removable: boolean } |
    { id: string; kind: 'release'; revision: string; removable: true } | null>(null);

  const openEntryDetail = (entry: MarketplaceEntry, kind: 'detail' | 'install' | 'feature' | 'preview' | 'manage', button: HTMLButtonElement | null) => {
    const key = appearance === 'showcase' && tab === 'installed' ? installedIdentity(entry) : `${entry.source}:${entry.id}:${entry.version}`;
    if (button && appearance === 'showcase' && selected && (tab === 'installed' ? installedIdentity(selected) === key : `${selected.source}:${selected.id}:${selected.version}` === key) && detailOrigin?.kind === kind) { setSelected(null); return; }
    const target = createRef<HTMLButtonElement>();
    target.current = button;
    const fallback = kind === 'detail' ? target : createRef<HTMLButtonElement>();
    const current = entry.details['bundled'] === true ? { version: entry.version } : installedEntry(entry, market.packages, market.installations);
    const installation = isReleaseEntry(entry) ? market.installations.find((item) => item.id === entry.id) : undefined;
    setDetailOrigin({ key, kind, triggerKind: kind, target, fallback, installedVersion: current?.version ?? null, installationRevision: installation?.revision ?? null });
    setSelected(entry);
  };
  useEffect(() => {
    if (!active || !destination || window.location.hash !== destination.hash || tab !== 'installed' ||
      !market.directoryKnown || market.directoryPending || studioOperation || dependencies || configuration) return;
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
    if (appearance === 'showcase') setStudioOperation({ kind, entry });
    else if (kind === 'config') setConfiguration(entry);
    else setDependencies(entry);
  }, [active, destination, tab, market, studioOperation, dependencies, configuration, appearance]);
  const Card = appearance === 'showcase' ? StudioCard : MarketplaceCard;
  const Detail = appearance === 'showcase' ? StudioInspector : MarketplaceDetail;
  function renderDetail(inspected: MarketplaceEntry | null = selected) {
    const installation = inspected && isReleaseEntry(inspected) ? market.installations.find((item) => item.id === inspected.id) : undefined;
    const item = inspected ? market.installedEntries.find((candidate) => installedIdentity(candidate.entry) === installedIdentity(inspected)) : undefined;
    const bundled = inspected?.details['bundled'] === true;
    const enabledKey = inspected ? installedIdentity(inspected) : '';
    const enabled = market.enabledOperations.get(enabledKey);
    const installed = inspected ? bundled ? { version: inspected.version } : installedEntry(inspected, market.packages, market.installations) : undefined;
    const configurationAvailable = !!inspected && !bundled && entryConfigurationTargets(inspected, market.installations).length > 0;
    return <Detail
      activity={appearance === 'showcase' ? <StudioActivity action={market.action} progress={market.installationProgress} /> : undefined}
      initialPanel={detailOrigin?.kind === 'install' ? 'update' : 'overview'}
      onAppearanceChange={onAppearanceChange ? (value: MarketplaceExperienceKind) => { setSelected(null); onAppearanceChange(value); } : undefined}
      entry={active ? inspected : null}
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
      onConfigure={inspected && configurationAvailable ? () => {
        if (appearance === 'showcase') setStudioOperation({ kind: 'config', entry: inspected });
        else { setConfiguration(inspected); setSelected(null); }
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
        ? () => { if (appearance === 'showcase') setStudioOperation({ kind: 'dependencies', entry: inspected }); else { setDependencies(inspected); setSelected(null); } } : undefined}
      onClose={() => setSelected(null)}
      onDownload={() => { if (inspected) market.download(inspected); }}
      onBeginInstall={() => {
        if (!inspected) return;
        setSelected(inspected);
        setDetailOrigin((origin) => origin ? { ...origin, kind: 'install', installedVersion: installed?.version ?? null, installationRevision: installation?.revision ?? null } : origin);
      }}
      onInstall={() => { if (inspected) market.install(inspected); }}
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
  const renderCard = (
    entry: MarketplaceEntry,
    installed?: Pick<PackageInfo, 'version'>,
    removable = true,
    removeDisabled = false,
  ) => {
    installed ??= appearance === 'showcase' && entry.details['bundled'] === true ? { version: entry.version } : undefined;
    const key = appearance === 'showcase' && tab === 'installed' ? installedIdentity(entry) : `${entry.source}:${entry.id}:${entry.version}`;
    const origin = detailOrigin?.key === key ? detailOrigin : null;
    const openDetail = (kind: 'detail' | 'install' | 'preview' | 'manage', button: HTMLButtonElement) => {
      openEntryDetail(entry, kind, button);
    };
    const installation = market.installations.find((item) => item.id === entry.id && isReleaseEntry(entry));
    const enabledOperation = market.enabledOperations.get(installedIdentity(entry));
    const expanded = appearance === 'showcase' && !!selected && (tab === 'installed' ? installedIdentity(selected) === key : `${selected.source}:${selected.id}:${selected.version}` === key);
    return (
    <Card
      key={key}
      entry={entry}
      expanded={expanded}
      enablePending={enabledOperation?.phase === 'pending'}
      enableUnknown={enabledOperation?.phase === 'unknown' || enabledOperation?.phase !== 'pending' && !!(entry.details['bundled'] === true || installation) && !market.enabledKnown}
      enableChecking={enabledOperation?.checking ?? false}
      enablePrevious={enabledOperation?.previous}
      onCheckState={entry.details['bundled'] === true || installation ? () => market.checkEnabledState(installedIdentity(entry)) : undefined}
      installed={installed}
      onDependencies={installed && entry.details['bundled'] !== true && dependencyTarget(entry) ? () => appearance === 'showcase' ? setStudioOperation({ kind: 'dependencies', entry }) : setDependencies(entry) : undefined}
      removable={removable}
      removeDisabled={removeDisabled}
      cleanupWarning={entry.details['plugin_kind'] === 'server' && market.cleanupWarnings.includes(entry.id)}
      installation={installation}
      clientState={installation ? market.installationClients.find((item) => item.id === installation.id && item.revision === installation.revision) : undefined}
      browserStatus={installation ? market.installationBrowserStatus(installation) : undefined}
      onSetEnabled={entry.details['bundled'] === true ? (enabled) => market.setBundledEnabled(entry.id, enabled) : installation ? (enabled) => market.setInstallationEnabled(installation.id, installation.revision, enabled) : undefined}
      bundledEnabled={entry.details['bundled'] === true ? market.bundledEnabled(entry.id) : undefined}
      onRetryBrowser={installation ? () => market.retryInstallationBrowser(installation.id, installation.revision) : undefined}
      installedTab={tab === 'installed'}
      busy={market.action.pending}
      detailTriggerRef={origin?.triggerKind === 'detail' ? origin.target : origin?.fallback}
      manageTriggerRef={origin?.triggerKind === 'manage' ? origin.target : undefined}
      previewTriggerRef={origin?.triggerKind === 'preview' ? origin.target : undefined}
      installTriggerRef={origin?.triggerKind === 'install' ? origin.target : undefined}
      onDetail={(button) => openDetail('detail', button)}
      onManage={(button) => openDetail('manage', button)}
      onPreviewDetail={(button) => openDetail('preview', button)}
      onDownload={() => market.download(entry)}
      onInstall={(button) => openDetail('install', button)}
      onRemove={() => {
        if (appearance === 'showcase') {
          if (installed) openRemoval(entry, removable);
          return;
        }
        if (installation) { setRemoval({ id: installation.id, kind: 'release', revision: installation.revision, removable: true }); return; }
        const kind = entry.details['plugin_kind'];
        if (installed && (kind === 'server' || kind === 'browser')) setRemoval({ id: entry.id, kind, removable });
      }}
      onConfigure={() => appearance === 'showcase' ? setStudioOperation({ kind: 'config', entry }) : setConfiguration(entry)}
    />
    );
  };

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
  const categories = market.query.kind
    ? marketplaceCategories[market.query.kind]
    : [...new Set(Object.values(marketplaceCategories).flat())];
  const page = Math.floor(market.catalog.offset / Math.max(1, market.catalog.limit)) + 1;
  const pages = Math.max(1, Math.ceil(market.catalog.total / Math.max(1, market.catalog.limit)));
  const advanced = [
    market.query.supports_mcp,
    market.query.platform,
    market.query.architecture,
    market.query.restart_policy,
    market.query.supports_agent,
  ].filter((value) => value !== undefined).length;
  const selectedEntry = selected && detailOrigin?.kind !== 'install'
    ? (tab === 'installed' ? market.installedEntries.map((item) => item.entry) : market.catalog.entries)
      .find((entry) => tab === 'installed' ? installedIdentity(entry) === installedIdentity(selected) : entry.id === selected.id && entry.source === selected.source) ?? selected
    : selected;

  if (migration.selected) return <div hidden={!active} className="h-full min-h-0 min-w-0">
    <MigrationWorkspace key={migration.selected.key} session={migration.selected} visible={active} onBack={migration.close} />
  </div>;

  return (
    <div className="@container/marketplace-page relative h-full min-h-0 min-w-0 w-full overflow-hidden" data-marketplace-experience={appearance}>
    <section
      ref={migration.listFocus}
      tabIndex={-1}
      hidden={!active}
      className={`${active ? 'flex' : 'hidden'} @container/marketplace h-full min-h-0 min-w-0 w-full flex-1 flex-col text-[15px] ${appearance === 'showcase' ? 'overflow-hidden' : 'gap-3.5 overflow-y-auto overscroll-contain px-6 pb-7 pt-[22px] @max-[900px]/marketplace-page:px-4 @max-[900px]/marketplace-page:pb-6 @max-[900px]/marketplace-page:pt-4'}`}
      data-product-page="marketplace"
    >
      {missingEntry && <p role="status" className="flex items-center gap-3 px-studio-gutter pt-4 text-sm text-warning">
        <span className="min-w-0 wrap-anywhere">已安装目录中未找到 {missingEntry}</span>
        <button type="button" className="shrink-0 text-studio-black underline underline-offset-4" onClick={() => { setTab('discover'); setMissingEntry(''); }}>查看发现页</button>
        <button type="button" className="shrink-0 text-studio-black" onClick={() => setMissingEntry('')}>关闭</button>
      </p>}
      {appearance === 'showcase' ? <MarketplaceStudio
        market={market}
        visible={active}
        tab={tab}
        onTabChange={setTab}
        onPatch={patch}
        onClear={clear}
        onImport={() => setStudioOperation({ kind: 'import' })}
        onUpload={() => setStudioOperation({ kind: 'upload' })}
        onResources={() => setStudioOperation({ kind: 'resources' })}
        renderCard={renderCard}
        onOpen={openEntryDetail}
        onDependencies={(entry) => setStudioOperation({ kind: 'dependencies', entry })}
        onConfigure={(entry) => setStudioOperation({ kind: 'config', entry })}
        inspection={selectedEntry ? renderDetail(selectedEntry) : null}
        versionAction={onAppearanceChange ? <Button type="button" variant="ghost" size="sm" onClick={() => onAppearanceChange('classic')}>切回旧版</Button> : null}
      /> : <>
      <header className="flex min-w-0 shrink-0 flex-wrap items-center gap-3">
        <h1 className="text-[24px] font-semibold text-[color:var(--text-strong)]">资源市场</h1>
        <div className="flex h-9 min-w-0 max-w-72 flex-[1_1_13rem] items-center gap-2 rounded-lg border border-[color:var(--hairline)] bg-[color:var(--card)] px-3">
          <Search className="size-3.5 shrink-0 text-[color:var(--text-ghost)]" aria-hidden="true" />
          <Input
            aria-label="搜索市场"
            placeholder="搜索名称、用途、关键词或作者…"
            value={market.query.q ?? ''}
            onChange={(event) => patch({ q: event.target.value })}
            className="h-full w-full border-0 bg-transparent shadow-none"
          />
        </div>
        <div className="flex min-w-0 flex-[1_1_22.5rem] flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" size="sm" disabled={market.loading} onClick={market.refresh}>
            <RefreshCw className={market.loading ? 'animate-spin' : ''} />
            刷新
          </Button>
          <Button variant="outline" size="sm" onClick={() => setLocalImport(true)}>
            <FolderInput />
            本地导入
          </Button>
          {tab === 'installed' && <Button variant="outline" size="sm" disabled={market.action.pending} onClick={() => setResources(true)}>托管资源</Button>}
          <Button size="sm" onClick={() => setUpload(true)}>
            <CloudUpload />
            上传发布
          </Button>
          {onAppearanceChange && <Button variant="ghost" size="sm" onClick={() => onAppearanceChange('showcase')}>体验新版</Button>}
        </div>
      </header>

      <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-3">
        <div className="flex h-7 items-center rounded-lg bg-[color:var(--surface-sunken)] p-0.5">
          {[
            { id: 'discover', label: '发现资源' },
            { id: 'installed', label: `已安装 ${market.installedEntries.length}` },
          ].map((entry) => (
            <button
              key={entry.id}
              type="button"
              data-current={tab === entry.id}
              onClick={() => setTab(entry.id)}
              className="h-6 rounded-md px-3 text-[13px] text-[color:var(--text-muted)] data-[current=true]:bg-[color:var(--card)] data-[current=true]:font-medium data-[current=true]:text-[color:var(--text-strong)]"
            >
              {entry.label}
            </button>
          ))}
        </div>
        <span
          className="min-w-0 flex-1 truncate text-right font-mono text-[12px] text-[color:var(--text-ghost)]"
          title={services.marketplace.currentUrl()}
        >
          {services.marketplace.currentUrl()}
        </span>
      </div>

      <div className="flex min-h-[240px] min-w-0 flex-1 gap-4">
        <aside className="hidden w-42 shrink-0 flex-col gap-0.5 @min-[720px]/marketplace:flex" aria-label="市场导航">
          {tab === 'discover' ? (
            <>
              <p className="px-2 pb-1.5 text-[12px] text-[color:var(--text-faint)]">条目类型</p>
              {kindNav.map((entry) => (
                <button
                  key={entry.label}
                  type="button"
                  data-current={(market.query.kind ?? undefined) === entry.value}
                  onClick={() => {
                    const next: Record<string, unknown> = { ...market.query, offset: 0 };
                    delete next.kind;
                    delete next.category;
                    if (entry.value) next.kind = entry.value;
                    market.setQuery(marketplaceQuery(next));
                  }}
                  className={navItem}
                >
                  {entry.label}
                </button>
              ))}
              <p className="px-2 pt-3.5 pb-1.5 text-[12px] text-[color:var(--text-faint)]">适用项目</p>
              {appliesNav.map((entry) => (
                <button
                  key={entry.value}
                  type="button"
                  data-current={market.query.applies_to === entry.value}
                  onClick={() =>
                    market.query.applies_to === entry.value
                      ? clear('applies_to')
                      : patch({ applies_to: entry.value })
                  }
                  className={navItem}
                >
                  {entry.label}
                </button>
              ))}
              <div className="mt-auto border-t border-[color:var(--hairline)] pt-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start text-[12px] text-[color:var(--text-muted)]"
                  onClick={() => setFilters(true)}
                >
                  <SlidersHorizontal />
                  兼容性与能力筛选
                  {advanced > 0 && (
                    <span className="font-mono text-[color:var(--primary)]">{advanced}</span>
                  )}
                </Button>
              </div>
            </>
          ) : (
            <p className="px-2 pt-1 text-[12px] leading-5 text-[color:var(--text-faint)]">
              来自宿主安装目录
              <br />
              {market.installedEntries.length} 项
            </p>
          )}
        </aside>

        <div className="hidden w-px shrink-0 bg-[color:var(--hairline)] @min-[720px]/marketplace:block" />

        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
          <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-2">
            <span className="text-[12px] text-[color:var(--text-faint)]" aria-live="polite">
              {market.loading
                ? '正在检索…'
                : tab === 'discover'
                  ? `${market.catalog.total} 个结果`
                  : `${market.installedEntries.length} 项已安装`}
            </span>
            {tab === 'discover' && (
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  data-current={!market.query.category}
                  onClick={() => clear('category')}
                  className={chipItem}
                >
                  全部分类
                </button>
                {categories.slice(0, 8).map((value) => (
                  <button
                    key={value}
                    type="button"
                    data-current={market.query.category === value}
                    onClick={() =>
                      market.query.category === value ? clear('category') : patch({ category: value })
                    }
                    className={chipItem}
                  >
                    {categoryLabels[value] ?? value}
                  </button>
                ))}
              </div>
            )}
            <div className="flex-1" />
            {tab === 'discover' && pages > 1 && (
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={market.loading || !market.catalog.offset}
                  onClick={() => patch({ offset: Math.max(0, market.catalog.offset - market.catalog.limit) })}
                >
                  <ChevronLeft />
                  上一页
                </Button>
                <span className="font-mono text-[12px] text-[color:var(--text-faint)]">
                  {page} / {pages}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={
                    market.loading ||
                    market.catalog.offset + market.catalog.limit >= market.catalog.total
                  }
                  onClick={() => patch({ offset: market.catalog.offset + market.catalog.limit })}
                >
                  下一页
                  <ChevronRight />
                </Button>
              </div>
            )}
          </div>

          {market.error && (
            <div
              className="flex flex-wrap items-center gap-3 rounded-xl border border-[color:var(--warning)]/40 bg-[color:var(--warning)]/8 px-4 py-3 text-[13px] text-[color:var(--text-body)]"
              role="alert"
            >
              <span className="text-[color:var(--warning)]">资源服务不可用</span>
              <span className="min-w-0 truncate">{market.error}</span>
              <div className="flex-1" />
              <Button variant="outline" size="sm" onClick={market.refresh}>
                重试
              </Button>
            </div>
          )}

          {market.packageError ? (
            <p className="text-[13px] text-[color:var(--warning)]" role="alert">
              安装目录读取失败，请刷新重试。
            </p>
          ) : null}
          {tab === 'installed' && market.installedMetadataError && (
            <p className="text-[12px] text-[color:var(--text-muted)]" role="status">
              市场描述暂不可用，仍可配置和管理已安装的插件。
            </p>
          )}

          {tab === 'installed' && <SlotAudit services={services} />}

          <div
            className="grid min-h-0 min-w-0 flex-1 content-start gap-2.5 overflow-auto pb-1 [grid-template-columns:repeat(auto-fill,minmax(min(100%,18.75rem),1fr))]"
            data-marketplace-grid
            aria-busy={market.loading}
          >
            {tab === 'discover'
              ? market.catalog.entries.map((entry) => renderCard(entry, installedEntry(entry, market.packages, market.installations)))
              : market.installedEntries.map(({ entry, installed, removable, removeDisabled }) =>
                  renderCard(entry, installed, removable, removeDisabled),
                )}
          </div>

          {tab === 'discover' && !market.loading && !market.error && market.catalog.entries.length === 0 && (
            <div className="flex min-h-40 items-center justify-center rounded-xl border border-dashed border-[color:var(--hairline-strong)]">
              <p className="text-[13px] text-[color:var(--text-faint)]">没有匹配的资源</p>
            </div>
          )}
          {tab === 'installed' && !market.directoryKnown && <p role="status" className="text-xs text-muted-foreground">
            {market.directoryPending ? '正在读取安装目录…' : '安装目录尚未确认，请刷新后再判断是否已安装。'}
          </p>}
          {tab === 'installed' && market.directoryKnown && !market.installedEntries.length && (
            <div className="flex min-h-40 items-center justify-center rounded-xl border border-dashed border-[color:var(--hairline-strong)]">
              <p className="text-[13px] text-[color:var(--text-faint)]">还没有安装插件</p>
            </div>
          )}
        </div>
      </div>

      </>}
      <ActionFeedback {...market.action} />
      <StudioEnabledActivity market={market} />
      {appearance === 'showcase' ? !selected && !studioOperation && <StudioActivity action={market.action} progress={market.installationProgress} /> : market.action.pending && <InstallationProgress value={market.installationProgress} />}

      <Sheet open={active && appearance === 'classic' && filters} onOpenChange={setFilters}>
        <SheetContent side="right" className="w-full gap-0 bg-[color:var(--card)] p-0 sm:max-w-90">
          <SheetHeader className="border-b border-[color:var(--hairline)] p-5">
            <SheetTitle className="text-[16px] text-[color:var(--text-strong)]">
              兼容性与能力筛选
            </SheetTitle>
            <SheetDescription className="text-[12px] text-[color:var(--text-faint)]">
              只在发现资源时生效；切换条目类型会清空分类。
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 overflow-auto p-5">
            <MarketplaceAdvancedFilters query={market.query} onChange={market.setQuery} />
          </div>
        </SheetContent>
      </Sheet>

      {appearance === 'classic' && renderDetail()}
      {appearance === 'showcase' ? <MarketplaceOperations operation={studioOperation} services={services} market={market} visible={active} onClose={() => setStudioOperation(null)} /> : <>
      <PluginDependencies client={services.client} target={dependencies ? dependencyTarget(dependencies) : null} visible={active}
        onUpdated={async (signal) => {
          const target = dependencies ? dependencyTarget(dependencies) : null;
          if (target) await services.afterDependencies(target, signal);
          market.refresh();
        }}
        name={dependencies?.name ?? ''} onClose={() => setDependencies(null)} />
      <MarketplaceConfiguration
        key={configuration ? `${configuration.source}:${configuration.id}` : 'closed'}
        entry={configuration}
        visible={active}
        installations={market.installations}
        services={services}
        onClose={() => setConfiguration(null)}
        onApplied={market.refresh}
      />
      <MarketplaceUploadDialog
        open={upload}
        visible={active}
        onOpenChange={setUpload}
        marketplace={services.marketplace}
        onPublished={market.refresh}
      />
      <LocalImportDialog open={localImport} visible={active} onOpenChange={setLocalImport} services={services} onImported={market.refresh} />
      <DialogShell open={active && resources} onOpenChange={setResources} title="托管资源引用与清理"
        description="先检查服务器托管的组件、工具和缓存引用，再清理确认没有引用的资源。正在运行和安装恢复仍引用的资源会保留。"
        footer={<><Button variant="outline" onClick={() => setResources(false)}>关闭</Button>
          <Button variant="outline" disabled={market.action.pending} onClick={() => market.cleanupResources(true)}>检查资源引用</Button>
          {market.cleanupResult?.dryRun && <Button disabled={market.action.pending} onClick={() => market.cleanupResources(false)}>清理未引用资源</Button>}</>}>
        {market.action.pending && <InstallationProgress value={market.installationProgress} />}
        {market.cleanupResult && <><p role="status">{market.cleanupResult.dryRun ? '检查完成，可查看候选资源。执行清理时服务器会重新核对引用。' : '资源清理任务已完成。'}</p>
          <JsonResult value={market.cleanupResult.data} />
          {market.cleanupResult.logId && <p>日志 ID：<code>{market.cleanupResult.logId}</code></p>}</>}
      </DialogShell>
      </>}
      <DialogShell
        open={active && appearance === 'classic' && !!removal}
        onOpenChange={(open) => {
          if (!open) setRemoval(null);
        }}
        title={removal?.removable ? '卸载插件' : '停用宿主插件'}
        description={`确认${removal?.removable ? '卸载' : '停用'} ${removal?.id ?? ''}？插件将停止并撤销其扩展。`}
        footer={
          <>
            <Button variant="outline" onClick={() => setRemoval(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (removal?.kind === 'release') market.removeInstallation(removal.id, removal.revision);
                else if (removal?.removable) market.remove(removal.kind, removal.id);
                else if (removal)
                  void market.action.run(async (signal) => {
                    await services.serverPlugins.unload(removal.id, signal);
                    await services.installed.refresh(signal);
                  });
                setRemoval(null);
              }}
            >
              确认{removal?.removable ? '卸载' : '停用'}
            </Button>
          </>
        }
      />
    </section>
    </div>
  );
}
