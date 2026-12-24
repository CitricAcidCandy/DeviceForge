import { windowsInstaller } from './distribution.ts';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { errorLogId, useAction, useSnapshot } from './hooks.ts';
import type { MarketplaceServices } from './services.ts';
import type { MarketplaceEntry, MarketplaceQuery, MarketplaceSnapshot } from '../model/index.ts';
import type { PackageMediaType } from './api/index.ts';
import {
  installBlock, installedPackage, localInstallationEntry, localPackageEntry, localServerEntry, newerVersion, pluginKind,
} from './presentation.ts';
import { isReleaseEntry, marketInstallationSource, ownedInstallationComponents, type PluginInstallation } from './installations.ts';
import { collectCatalog, useInstalledMetadata } from './use-installed-metadata.ts';
import { installedIdentity } from './studio/installed-catalogue.ts';
import { installationBrowserStatus } from './browser-state.ts';

export interface EnabledOperation {
  readonly phase: 'pending' | 'unknown';
  readonly previous?: boolean;
  readonly target?: boolean;
  readonly checking?: boolean;
  readonly message?: string;
  readonly logId?: string | null;
}

function waitForEnabled<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const aborted = () => { signal.removeEventListener('abort', aborted); reject(signal.reason ?? new Error('已停止等待，请检查当前状态。')); };
    signal.addEventListener('abort', aborted, { once: true });
    void task.then(resolve, reject).finally(() => signal.removeEventListener('abort', aborted));
    if (signal.aborted) aborted();
  });
}

export function useMarketplace(services: MarketplaceServices, active: boolean, installedTab: boolean, localInstalledSearch = false) {
  const [query, setQuery] = useState<MarketplaceQuery>({ limit: 24 });
  const [catalog, setCatalog] = useState<MarketplaceSnapshot>({ entries: [], total: 0, offset: 0, limit: 24 });
  const [showInstalled, setShowInstalled] = useState(false);
  const [loading, setLoading] = useState(true), [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const [classificationOptions, setClassificationOptions] = useState<import('./classification.ts').PluginClassification>();
  const [cleanupResult, setCleanupResult] = useState<{ readonly data: unknown; readonly logId: string | null; readonly dryRun: boolean } | null>(null);
  const [enabledOperations, setEnabledOperations] = useState<ReadonlyMap<string, EnabledOperation>>(new Map());
  const enabledSequences = useRef(new Map<string, number>());
  const enabledInFlight = useRef(new Map<string, AbortController>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; for (const controller of enabledInFlight.current.values()) controller.abort(); };
  }, []);
  useEffect(() => { if (!active) for (const controller of enabledInFlight.current.values()) controller.abort(); }, [active]);
  const source = useSyncExternalStore(
    services.marketplace.subscribe, services.marketplace.currentUrl, services.marketplace.currentUrl,
  );
  const state = useSnapshot(services.installed), action = useAction();
  const progressSource = useMemo(() => ({
    snapshot: services.installations.progressSnapshot,
    subscribe: (listener: (value: ReturnType<typeof services.installations.progressSnapshot>) => void) =>
      services.installations.subscribeProgress(() => listener(services.installations.progressSnapshot())),
  }), [services]);
  const installationProgress = useSnapshot(progressSource);
  const installations = state.browser?.installations ?? [], clients = state.browser?.clients ?? [];
  const packages = [...state.serverPackages, ...(state.browser?.packages ?? [])];
  const canCheckUpdates = installations.length > 0 || packages.length > 0;
  const metadata = useInstalledMetadata(services.marketplace, active && (installedTab || canCheckUpdates), generation);
  const owned = ownedInstallationComponents(installations);
  const browseInstalledLocally = installedTab && localInstalledSearch;
  const localPages = (!query.kind || query.kind === 'plugin') && (canCheckUpdates || state.serverPlugins.length > 0 || !!state.browser?.bundled.length);
  // 本地翻页只变更展示范围，沿用同一批查询结果。
  const requestKey = JSON.stringify(localPages ? { ...query, offset: undefined } : query);
  useEffect(() => {
    if (!active) { action.cancel(); return; }
    if (browseInstalledLocally) { setLoading(false); return; }
    const controller = new AbortController(), signal = AbortSignal.any([controller.signal, services.context.signal]);
    setLoading(true); setError(null);
    const request: MarketplaceQuery = JSON.parse(requestKey);
    setCatalog({ entries: [], total: 0, offset: request.offset ?? 0, limit: request.limit ?? 24 });
    const timer = setTimeout(() => {
      const search = localPages ? collectCatalog(services.marketplace, request, signal) : services.marketplace.search(request, signal);
      void search.then((value) => {
        if (!signal.aborted) { setCatalog(value); setClassificationOptions(value.classifications); }
      }).catch((reason: unknown) => {
        if (!signal.aborted) setError(reason instanceof Error ? reason.message : '市场加载失败');
      }).finally(() => { if (!signal.aborted) setLoading(false); });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [services, active, requestKey, localPages, source, generation, browseInstalledLocally]);
  useEffect(() => { setClassificationOptions(undefined); }, [source]);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void services.installed.refresh(controller.signal).catch(() => undefined);
    return () => controller.abort();
  }, [services, active, generation]);
  const refresh = () => setGeneration((value) => value + 1);
  function observedEnabled(key: string): boolean | undefined {
    const snapshot = services.installed.snapshot();
    if (!snapshot.browser?.known || snapshot.browser.pending) return undefined;
    if (key.startsWith('release:')) return snapshot.browser.installations.find((item) => `release:${item.id}` === key)?.enabled;
    const bundled = snapshot.browser.bundled.find((item) => `bundled:${item.id}` === key);
    return bundled?.phase === 'loaded' ? true : bundled?.phase === 'disabled' ? false : undefined;
  }
  function setEnabled(key: string, previous: boolean, target: boolean, command: (signal: AbortSignal) => Promise<unknown>) {
    if (action.pending || enabledInFlight.current.has(key) || enabledOperations.get(key)?.phase === 'pending') return;
    const controller = new AbortController();
    enabledInFlight.current.set(key, controller);
    const signal = AbortSignal.any([controller.signal, services.context.signal]);
    const deadline = setTimeout(() => controller.abort(new Error('启停确认等待超时，请检查当前状态。')), 30_000);
    const sequence = (enabledSequences.current.get(key) ?? 0) + 1;
    enabledSequences.current.set(key, sequence);
    setEnabledOperations((current) => new Map(current).set(key, { phase: 'pending', previous, target }));
    void (async () => {
      try {
        await waitForEnabled(command(signal), signal);
        await waitForEnabled(services.installed.refreshBrowser(signal), signal);
        signal.throwIfAborted();
        if (observedEnabled(key) !== target) throw new Error('启停结果尚未确认，请检查该插件状态。');
        if (mounted.current && enabledSequences.current.get(key) === sequence)
          setEnabledOperations((current) => { const next = new Map(current); next.delete(key); return next; });
      } catch (reason) {
        if (mounted.current && enabledSequences.current.get(key) === sequence) setEnabledOperations((current) => new Map(current).set(key, {
          phase: 'unknown', previous, target,
          message: signal.aborted ? '等待已结束，请检查当前状态。' : reason instanceof Error ? reason.message : '启停结果尚未确认。',
          logId: errorLogId(reason),
        }));
      } finally {
        clearTimeout(deadline);
        if (enabledSequences.current.get(key) === sequence) enabledInFlight.current.delete(key);
      }
    })();
  }
  function checkEnabledState(key: string) {
    if (action.pending || enabledInFlight.current.has(key)) return;
    const previous: EnabledOperation = enabledOperations.get(key) ?? { phase: 'unknown' };
    const controller = new AbortController();
    enabledInFlight.current.set(key, controller);
    const signal = AbortSignal.any([controller.signal, services.context.signal]);
    const deadline = setTimeout(() => controller.abort(new Error('状态检查等待超时。')), 30_000);
    const sequence = (enabledSequences.current.get(key) ?? 0) + 1;
    enabledSequences.current.set(key, sequence);
    setEnabledOperations((current) => new Map(current).set(key, { ...previous, checking: true }));
    void (async () => {
      try {
        await waitForEnabled(services.installed.refreshBrowser(signal), signal);
        signal.throwIfAborted();
        if (observedEnabled(key) === undefined) throw new Error('当前启用状态仍未确认，请稍后再次检查。');
        if (mounted.current && enabledSequences.current.get(key) === sequence)
          setEnabledOperations((current) => { const next = new Map(current); next.delete(key); return next; });
      } catch (reason) {
        if (mounted.current && enabledSequences.current.get(key) === sequence) setEnabledOperations((current) => new Map(current).set(key, {
          ...previous, checking: false, message: signal.aborted ? '检查已结束，状态仍待确认。' : reason instanceof Error ? reason.message : '当前状态仍未确认。', logId: errorLogId(reason),
        }));
      } finally {
        clearTimeout(deadline);
        if (enabledSequences.current.get(key) === sequence) enabledInFlight.current.delete(key);
      }
    })();
  }
  function installer(entry: MarketplaceEntry) {
    const script = windowsInstaller(entry);
    if (script) services.download(new Blob([script], { type: 'application/octet-stream' }), 'DeviceForge-' + entry.version + '-setup.cmd');
  }
  function download(entry: MarketplaceEntry) {
    void action.run(async (signal) => {
      if (!entry.resource_id) throw new Error('条目没有资源摘要');
      const resource = await services.marketplace.download(entry.resource_id, signal, entry.source);
      signal.throwIfAborted();
      services.download(resource.blob, resource.filename);
    }, { pending: '正在下载并校验…', success: '文件已校验并开始保存' });
  }
  function install(entry: MarketplaceEntry) {
    void action.run(async (signal) => {
      if (isReleaseEntry(entry)) {
        const source = marketInstallationSource(entry), current = installations.find((item) => item.id === entry.id);
        if (current) {
          if (!newerVersion(entry.version, current.version)) throw new Error('当前条目不是更高版本');
          await services.installations.update(current.id, current.revision, source, signal);
        } else await services.installations.install(source, signal);
      } else {
        const blocked = installBlock(entry), kind = pluginKind(entry);
        if (blocked || !kind || !entry.resource_id) throw new Error(blocked ?? '插件运行位置无效');
        const previous = installedPackage(entry, packages);
        if (previous && !newerVersion(entry.version, previous.version)) throw new Error('当前条目不是更高版本');
        const resource = await services.marketplace.download(entry.resource_id, signal, entry.source);
        const mediaType: PackageMediaType = /\.zip$/iu.test(resource.filename) ? 'application/zip' :
          /\.(tgz|tar\.gz)$/iu.test(resource.filename) ? 'application/gzip' :
            resource.mediaType === 'application/zip' || resource.mediaType === 'application/gzip' ? resource.mediaType :
              (() => { throw new Error('插件包必须是 ZIP 或 TGZ'); })();
        if (previous) await services.packages.update(kind, entry.id, resource.blob, mediaType, signal, entry.version);
        else await services.packages.upload(kind, resource.blob, mediaType, signal, { id: entry.id, version: entry.version });
      }
      await services.installed.refresh(signal);
    }, { pending: '正在校验并安装插件…', success: isReleaseEntry(entry) ? '安装调用完成，请核对安装与本客户端状态' : '插件包已安装，请在已安装列表核对状态并启用' });
  }
  const bestMetadata = (id: string, test: (entry: MarketplaceEntry) => boolean) =>
    [...catalog.entries, ...metadata.entries].filter((entry) => entry.id === id && test(entry))
      .reduce<MarketplaceEntry | null>((best, item) => !best || newerVersion(item.version, best.version) ? item : best, null);
  const localEntries = packages.filter((pkg) => !owned.has(`${pkg.kind}:${pkg.id}`)).map((pkg) => {
    const remote = bestMetadata(pkg.id, (entry) => pluginKind(entry) === pkg.kind);
    return { installed: { version: pkg.version },
      entry: remote && !remote.metadataIssues?.length ? remote : localPackageEntry(pkg, state.serverPlugins.find((entry) => entry.id === pkg.id)),
      removable: true, removeDisabled: false };
  });
  const builtinEntries = state.serverPlugins.filter((plugin) => !owned.has(`server:${plugin.id}`) &&
    !packages.some((pkg) => pkg.kind === 'server' && pkg.id === plugin.id)).map((plugin) => ({
      installed: { version: plugin.version }, entry: localServerEntry(plugin), removable: false,
      removeDisabled: plugin.protected || plugin.state !== 'loaded',
    }));
  const releaseEntries = installations.map((installation) => {
    const remote = bestMetadata(installation.id, isReleaseEntry), local = localInstallationEntry(installation);
    return { installed: { version: installation.version },
      entry: remote && !remote.metadataIssues?.length ? { ...remote, details: { ...remote.details, ...local.details } } : local,
      removable: true, removeDisabled: false };
  });
  const bundledEntries = (state.browser?.bundled ?? []).filter((entry) => !['external', 'unavailable'].includes(entry.phase) &&
    !owned.has(`browser:${entry.id}`) && !packages.some((pkg) => pkg.kind === 'browser' && pkg.id === entry.id)).map((entry) => ({
      installed: { version: entry.version }, removable: false, removeDisabled: false,
      entry: {
        metadata_version: 1, id: entry.id, kind: 'plugin' as const, name: entry.title, version: entry.version,
        summary: entry.summary ?? '',
        description: '', keywords: [], categories: ['function'], applies_to: ['deviceforge'],
        supports_mcp: 'none' as const, supports_agent: false, restart_policy: 'none' as const,
        platforms: [], architectures: [], source: '', sourceName: '官方随附',
        details: { plugin_kind: 'browser', bundled: true, ...(entry.error ? { bundled_error: entry.error } : {}) },
      },
    }));
  const installedEntries = [...bundledEntries, ...releaseEntries, ...localEntries, ...builtinEntries];
  const localVersions = new Map(installedEntries.map(item => [installedIdentity(item.entry), item.installed.version]));
  const visible = localPages && state.known && !showInstalled ? catalog.entries.filter(entry => {
    if (entry.kind !== 'plugin') return true;
    const current = localVersions.get(installedIdentity(entry));
    return !current || newerVersion(entry.version, current);
  }) : catalog.entries;
  const limit = query.limit ?? 24;
  const offset = Math.min(query.offset ?? 0, Math.max(0, Math.ceil(visible.length / limit) - 1) * limit);
  const discovery = localPages ? { ...catalog, offset, limit, total: visible.length, entries: visible.slice(offset, offset + limit) } : catalog;
  return {
    query, setQuery, catalog: discovery, classificationOptions, loading, error, packages, installations, installationClients: clients,
    showInstalled, hiddenInstalled: catalog.entries.length - visible.length,
    toggleInstalledVisibility() {
      setShowInstalled(current => !current);
      setQuery(current => ({ ...current, offset: 0 }));
    },
    installationProgress, installedEntries,
    directoryKnown: state.known, directoryPending: state.pending,
    installationBrowserStatus(installation: PluginInstallation) {
      return installationBrowserStatus(installation,
        clients.find((item) => item.id === installation.id && item.revision === installation.revision),
        state.browser?.known && !state.browser.pending ? state.browser.runtime : null);
    },
    cleanupWarnings: state.serverPlugins.filter((entry) => entry.cleanup_failed).map((entry) => entry.id),
    enabledOperations, checkEnabledState, enabledKnown: state.browser?.known === true,
    cancelEnabled(key: string) { enabledInFlight.current.get(key)?.abort(); },
    bundledEnabled: (id: string) => {
      if (!state.browser?.known) return undefined;
      const phase = state.browser?.bundled.find((entry) => entry.id === id)?.phase;
      return phase === 'loaded' ? true : phase === 'disabled' ? false : undefined;
    },
    setBundledEnabled(id: string, enabled: boolean) {
      if (!state.browser?.known) return;
      const phase = state.browser?.bundled.find((entry) => entry.id === id)?.phase;
      const previous = phase === 'loaded' ? true : phase === 'disabled' ? false : undefined;
      if (previous === undefined) return;
      setEnabled(`bundled:${id}`, previous, enabled, (signal) =>
        services.management.request({ action: 'setEnabled', source: 'bundled', id, enabled }, signal));
    },
    action, download, installer, install,
    remove(kind: 'server' | 'browser', id: string) {
      void action.run(async (signal) => { await services.packages.remove(kind, id, signal); await services.installed.refresh(signal); });
    },
    removeInstallation(id: string, revision: string) {
      void action.run(async (signal) => { await services.installations.uninstall(id, revision, signal); await services.installed.refresh(signal); });
    },
    setInstallationEnabled(id: string, revision: string, enabled: boolean) {
      if (!state.browser?.known) return;
      const current = installations.find((item) => item.id === id && item.revision === revision);
      if (!current) return;
      setEnabled(`release:${id}`, current.enabled, enabled, (signal) => services.installations.setEnabled(id, revision, enabled, signal));
    },
    retryInstallationBrowser(id: string, revision: string) {
      void action.run(async (signal) => { await services.installations.retryBrowser(id, revision, signal); await services.installed.refresh(signal); });
    },
    cleanupResult,
    cleanupResources(dryRun: boolean) {
      setCleanupResult(null);
      void action.run(async (signal) => {
        const result = await services.installations.cleanup(dryRun, signal);
        signal.throwIfAborted(); setCleanupResult({ ...result, dryRun }); return result;
      });
    },
    refresh, installedMetadataError: metadata.error, installedMetadataLoading: metadata.loading, packageError: state.error,
  };
}
