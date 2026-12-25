import { createCapabilityDirectory } from './capabilities.ts';
import { createPluginStorage } from './plugin-storage.ts';
import { createWindowBroker } from './workbench-windows.ts';
import { createWorkbenchSurfaces } from './workbench-surfaces.ts';
import type { HostContext, LocationSession, PluginDirectoryAccess, RevealResult, WebPluginRuntimeInfo } from '../plugin-sdk/index.ts';
import { scopeApplication } from './application-scope.ts';
import { locationError } from './location-highlight.ts';
import { createNavigation } from './navigation.ts';
import { createGlobalInput } from './global-input.ts';
import { createPluginDirectory } from './plugin-directory.ts';
import { linkedNavigation } from './feature-links.ts';

export function createApplicationAccess(controller: object, readRuntime: () => readonly WebPluginRuntimeInfo[],
  owner: Parameters<typeof createNavigation>[1], platform: (id: string) => boolean) {
  const capabilities = createCapabilityDirectory();
  const windows = createWindowBroker();
  const navigation = createNavigation(controller, owner, platform);
  const input = typeof document !== 'undefined' && typeof document.addEventListener === 'function'
    ? createGlobalInput(document) : null;
  const reports = new Map<string, () => { last_reveal: RevealResult | null }>();
  const directories = new Map<string, PluginDirectoryAccess>();
  const revealers = new Map<string, (locationId: string, signal: AbortSignal, providerId?: string) => Promise<RevealResult>>();
  async function inspect(id: string, indexOnly = false) {
    const directory = directories.get(id);
    if (!directory) return null;
    const plugins = await directory.list();
    if (directories.get(id) !== directory) return null;
    const anchors = [], feature_links = [];
    for (const plugin of indexOnly ? [] : plugins) {
      for (const location of plugin.locations) {
        const { feature, anchorId, locationId, available, reason, title, path, controlType } = location;
        if (!feature && !anchorId) continue;
        const { pluginId, packageId, components } = plugin;
        const base = { pluginId, title, locationId, path, available, reason,
          ...(packageId && { packageId }), ...(components && { components }), ...(controlType && { controlType }) };
        if (anchorId) anchors.push({ ...base, anchorId, mounted: navigation.mounted(pluginId, locationId) });
        if (feature) feature_links.push({ ...base, ...feature, keywords: location.keywords ?? [],
          resolved: !!feature.targetLocationId, mounted: !!feature.targetLocationId &&
            navigation.mounted(feature.targetPluginId, feature.targetLocationId) });
      }
    }
    const items = plugins.find(plugin => plugin.pluginId === id)?.locations ?? [];
    const counts: Record<string, number> = {};
    let available = 0, mounted = 0, precise = 0;
    for (const item of items) {
      const source = item.source ?? 'entry';
      counts[source] = (counts[source] ?? 0) + 1;
      if (item.available) available++;
      if (item.mounted) mounted++;
      if (item.precise) precise++;
    }
    const diagnostics = navigation.controls.index.diagnostics(id);
    return { ...reports.get(id)?.(), anchors, feature_links,
      function_index: { ...diagnostics, items, counts, total: items.length, available, mounted, precise,
        excludedCount: Object.values(diagnostics.excluded).reduce((sum, count) => sum + count, 0),
        mergedGroups: diagnostics.merged.length,
        mergedCount: diagnostics.merged.reduce((sum, group) => sum + group.count - 1, 0) } };
  }
  function attach(id: string, context: HostContext, declarations?: readonly import('../plugin-sdk/index.ts').StaticControl[]) {
    navigation.controls.index.start(id, owner(id)?.generation ?? 0, context.signal, declarations);
    const directory = createPluginDirectory(context, readRuntime, navigation.isAlias, navigation.controls);
    let last: RevealResult | null = null;
    const create = scopeApplication((signal, track) => {
      const plugins: PluginDirectoryAccess = {
        version: 1, featureIndex: 1, persistentIndex: 1,
        async rebuildIndex() {
          signal.throwIfAborted();
          const rebuilt = await navigation.controls.index.rebuild(id);
          signal.throwIfAborted();
          return rebuilt;
        },
        async list() {
          signal.throwIfAborted();
          const result = await directory.plugins.list();
          signal.throwIfAborted();
          return result;
        },
        subscribe(listener) {
          signal.throwIfAborted();
          return track(directory.plugins.subscribe(() => { if (!signal.aborted) listener(); }));
        },
      };
      const owned = new WeakSet<LocationSession>();
      const nav = linkedNavigation(navigation.access(id, signal, track, directory, result => {
        last = result;
      }), plugins, signal);
      const locate = nav.locate;
      if (locate) nav.locate = async request => {
        const session = await locate(request);
        owned.add(session);
        return session;
      };
      const global = input?.forPlugin(id, signal);
      if (global && locate) global.overlays = {
        ...global.overlays, anchorVersion: 1,
        async anchor(session, options) {
          if (!owned.has(session)) throw locationError('permission_denied');
          return session.overlay(options);
        },
      };
      return { ...global, plugins, navigation: nav,
        permissions: navigation.permissions.scope(id, signal, directory),
        ...capabilities(id, context, signal, track),
        windows: windows.scope(id, signal, nav),
        storage: createPluginStorage(id, signal),
        workbench: createWorkbenchSurfaces(id, signal),
      };
    });
    const access = create(context.signal, context.onDispose);
    directories.set(id, directory.plugins);
    if (access.navigation) {
      const nav = access.navigation;
      revealers.set(id, (locationId, signal, providerId = id) => nav.reveal({ pluginId: providerId, locationId, signal, highlight: true }));
    }
    reports.set(id, () => ({
      features: 1, feature_links_version: 1, persistent_index: 1,
      shortcuts: access.shortcuts?.version ?? 0, overlays: access.overlays?.version ?? 0,
      plugins: access.plugins?.version ?? 0, navigation: access.navigation?.version ?? 0,
      location_sessions: access.navigation?.sessionVersion ?? 0,
      target_permissions: access.permissions?.version ?? 0, capabilities: access.capabilities?.version ?? 0,
      windows: access.windows?.version ?? 0, storage: access.storage?.version ?? 0, workbench: access.workbench?.version ?? 0,
      controls: typeof access.navigation?.registerControl === 'function' ? 1 : 0,
      shortcut_status: access.shortcuts?.list() ?? [], last_reveal: last ? { ...last } : null,
    }));
    context.onDispose(() => {
      if (directories.get(id) === directory.plugins) { navigation.permissions.unload(id); directories.delete(id); reports.delete(id); revealers.delete(id); }
    });
    return Object.freeze({ ...context, ...access });
  }
  async function reveal(id: string, locationId: string, signal: AbortSignal): Promise<RevealResult> {
    return revealers.get(id)?.(locationId, signal) ?? { ok: false, code: 'plugin_unloaded' };
  }
  // A server-only provider may point to a browser anchor. The provider must
  // remain the requested identity, even if it has no browser context of its own.
  async function openFeature(id: string, locationId: string, signal: AbortSignal): Promise<RevealResult> {
    const open = revealers.get(id) ?? revealers.values().next().value;
    return open?.(locationId, signal, id) ?? { ok: false, code: 'plugin_unloaded' };
  }
  return { attach, inspect, reveal, openFeature, indexPackage: navigation.controls.index.indexPackage,
    rebuild: navigation.controls.index.rebuild,
    observeRoot: navigation.controls.index.observe, diagnostics: (id: string) => reports.get(id)?.() ?? null,
    dispose() { windows.dispose(); navigation.dispose(); reports.clear(); directories.clear(); revealers.clear(); return input?.dispose(); } };
}
