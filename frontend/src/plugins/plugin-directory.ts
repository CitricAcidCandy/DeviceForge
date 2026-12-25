import type {
  DirectoryPlugin, Dispose, HostContext, PluginDirectoryAccess, PluginLocation, WebPluginRuntimeInfo,
} from '../plugin-sdk/index.ts';
import { legacyModuleRoute } from './extensions/legacy-modules.ts';
import { display, inventory, newPlugin } from './plugin-directory-inventory.ts';
import { unavailable, type Control, type Feature, type createControlRegistry } from './control-registry.ts';
import { liveNodes, type IndexedControl } from './function-index.ts';
import { planPresentation, rememberedPlan } from './container-presentation.ts';

export interface DirectoryTarget {
  indexed?: IndexedControl;
  pageOwner?: string;
  link?: { feature: Feature; target?: DirectoryTarget };
  control?: Control;
  parent?: DirectoryTarget;
  pluginId: string;
  locationId: string;
  surface: string;
  entryId: string;
  route?: string;
  location: PluginLocation;
  generation?: number;
  view?: { pluginId: string; viewId: string };
}

type Owner = { pluginId: string; generation: number };
type Entry = Owner & { id: string; title: string };

export function createPluginDirectory(context: HostContext, readRuntime?: () => readonly WebPluginRuntimeInfo[],
  isAlias?: (id: string, locationId: string) => boolean, controls?: ReturnType<typeof createControlRegistry>): {
  plugins: PluginDirectoryAccess;
  resolve(pluginId: string, locationId?: string): Promise<DirectoryTarget[]>;
} {
  async function snapshot() {
    const { plugins, generations, panels, operationOwners } = await inventory(context, readRuntime);
    const targets = new Map<string, DirectoryTarget[]>();
    const ui = context.ui?.catalog();
    const extensions = context.extensions?.catalog();
    const points = context.extensions?.points?.catalog();
    const surfaces = context.extensions?.surfaces?.catalog();
    // 运行时已将旧模块映射到工作区页；仅在旧目录没有派生页时补齐。
    const pages = (ui?.pages ?? []).map(page => ({ ...page, group: page.navigation?.group ?? '插件',
      hidden: page.navigation?.hidden ?? false, description: page.navigation?.description, icon: page.navigation?.icon }));
    for (const item of extensions?.modules ?? []) {
      if (!pages.some(page => page.id === item.id && page.pluginId === item.pluginId && page.generation === item.generation))
        pages.push({ ...item, route: legacyModuleRoute(item.pluginId, item.route), group: '插件', hidden: false,
          workspaceId: null, description: undefined, icon: undefined });
    }
    const instances = context.ui?.snapshot?.().instances ?? [];
    const selected = context.devices?.snapshot().selected;
    function container(surface: string, provider?: string, pageId?: string) {
      const device = /^(deviceforge_devices|deviceforge_device_views|deviceforge_device_apps)\./.test(surface);
      const owner = device ? 'deviceforge_devices' : provider;
      const candidates = pages.filter(page => pageId ? page.id === pageId : page.pluginId === owner);
      const page = candidates.length === 1 ? candidates[0] : undefined;
      return page ? { route: page.route } : {};
    }
    const needsSelection = (surface: string) => ['deviceforge_devices.tools', 'deviceforge_devices.canvas-tools',
      'deviceforge_device_views.canvas-tools', 'deviceforge_device_views.canvas-overlay',
      'deviceforge_devices.screen-actions'].includes(surface);

    function add(kind: string, entry: Entry, parent: string, options: {
      route?: string; reason?: string | null; requirements?: readonly string[]; surfaceId?: string;
      keywords?: string[];
      view?: { pluginId: string; viewId: string };
    } = {}) {
      const { pluginId, generation, id } = entry;
      const current = generations.get(pluginId);
      if ((readRuntime || current !== undefined) && generation > 0 && generation !== current) return;
      const plugin = plugins.get(pluginId) ?? newPlugin(pluginId);
      plugins.set(pluginId, plugin);
      const surface = options.surfaceId ?? kind;
      const locationId = kind === 'surface' ? 'surface:' + surface + ':' + id : kind + ':' + id;
      if (isAlias?.(pluginId, locationId)) return;
      const title = display(entry.title) || id;
      const device = needsSelection(surface);
      const reason = plugin.enabled === false ? 'plugin_disabled' : device && !selected ? 'missing_context'
        : ['configuration_required', 'dependencies_required', 'recovery_blocked', 'failed'].includes(plugin.status)
          ? 'unavailable' : options.reason ?? null;
      const pageTitle = options.route && kind !== 'page' && kind !== 'sidebar'
        ? display(pages.find(page => page.route === options.route)?.title) : '';
      const location = { locationId, title, surface, path: [pageTitle, display(parent), title].filter(Boolean),
        ...(options.keywords?.length && { keywords: options.keywords }),
        available: !reason, reason, requirements: [...(device ? ['device:selected'] : []), ...options.requirements ?? []] };
      const list = targets.get(pluginId) ?? [];
      list.push({ pluginId, locationId, surface, entryId: id, location, generation, ...(options.view && { view: options.view }),
        ...(options.route ? { route: options.route } : {}) });
      targets.set(pluginId, list);
      return plugin;
    }

    // 路由冲突时保留入口并明确不可用，不能按注册顺序选择另一个提供者。
    const routes = new Set<string>(), duplicates = new Set<string>();
    for (const page of pages) {
      if (routes.has(page.route)) duplicates.add(page.route);
      routes.add(page.route);
    }
    for (const page of pages) {
      const options = { route: page.route, reason: duplicates.has(page.route) ? 'unavailable' : null };
      const plugin = add('page', page, page.group, options);
      if (!plugin) continue;
      if (!page.hidden) add('sidebar', page, '侧边栏', options);
      if (plugin.name === page.pluginId) plugin.name = display(page.title) || plugin.name;
      plugin.description ||= display(page.description);
      plugin.category ||= display(page.group) || null;
      plugin.icon ||= display(page.icon) || null;
    }
    for (const entry of points?.contributions ?? []) {
      const definition = points?.definitions.find(item => item.id === entry.point.id);
      const data = entry.data && typeof entry.data === 'object' && !Array.isArray(entry.data) ? entry.data : {};
      const publicTitle = ['deviceforge_shell.header', 'deviceforge_shell.sidebar', 'deviceforge_shell.footer',
        'deviceforge_shell.page', 'deviceforge_devices.tools', 'deviceforge_devices.canvas-tools',
        'deviceforge_settings.sections'].includes(entry.point.id);
      const title = (publicTitle && (display(data.title) || display(ui?.views.find(view =>
        view.pluginId === entry.provider.pluginId && view.id === data.viewId)?.title))) || definition?.title || entry.point.id;
      const view = typeof data.viewId === 'string' && data.pluginId === entry.provider.pluginId
        ? { pluginId: data.pluginId, viewId: data.viewId } : undefined;
      const pageId = entry.point.id.startsWith('deviceforge_shell.') && typeof data.pageId === 'string' ? data.pageId : undefined;
      // Only this versioned public contribution contract exposes commandId.
      const command = entry.state === 'active' && entry.point.id === 'deviceforge_devices.canvas-tools' &&
        entry.point.version === '1' && data.kind === 'command' && typeof data.commandId === 'string' &&
        extensions?.commands?.find(c => c.pluginId === entry.provider.pluginId &&
          c.generation === entry.provider.generation && c.id === data.commandId);
      add('point', { ...entry.provider, id: entry.id, title }, definition?.title ?? entry.point.id, {
        ...(command && { keywords: [command.id, display(command.title)].filter(word => word && word !== title) }),
        ...container(entry.point.id, definition?.provider?.pluginId, pageId), ...(view && { view }),
        surfaceId: entry.point.id,
        reason: entry.state !== 'active' ? 'unavailable'
          : entry.mode === 'replace' && !entry.selected ? 'not_mounted' : null,
      });
    }
    for (const entry of surfaces?.contributions ?? []) {
      const matches = (ref: { id: string; version: string }) =>
        ref.id === entry.surface.id && ref.version === entry.surface.version;
      const definition = surfaces?.definitions.find(matches);
      const mounted = surfaces?.presentations?.filter(item => matches(item.surface))
        .flatMap(item => item.entries.filter(value => value.id === entry.id)) ?? [];
      const resolved = mounted.find(value => value.state === 'active') ?? mounted[0] ?? entry;
      const pageId = entry.when.find(rule => rule.path === '/context/pageId')?.equals;
      const workspaceId = entry.when.find(rule => rule.path === '/context/workspaceId')?.equals;
      const panelPage = entry.surface.id === 'deviceforge_shell.workspace-panels'
        ? pages.find(page => page.id === pageId || (typeof workspaceId === 'string' && page.workspaceId === workspaceId))
        : undefined;
      const reason = resolved.reason === 'condition_false' && entry.when.some(rule => rule.path.startsWith('/context/permissions/'))
        ? 'permission_denied' : resolved.reason === 'condition_false' || resolved.reason === 'context_invalid'
        ? 'missing_context' : resolved.reason === 'owner_inactive' ? 'plugin_unloaded' : 'unavailable';
      add('surface', { ...entry.provider, id: entry.id, title: entry.title }, definition?.title ?? entry.surface.id, {
        surfaceId: entry.surface.id,
        ...container(entry.surface.id, definition?.provider?.pluginId, panelPage?.id),
        reason: reason === 'permission_denied' && resolved.state !== 'active' ? reason : definition?.available === false ? 'unavailable'
          : resolved.state === 'active' || (panelPage && entry.state === 'active' && resolved.reason === 'condition_false') ? null : reason,
        requirements: [...(definition?.requirements.map(item => item.kind + ':' + item.id) ?? []),
          ...(panelPage ? ['page:' + panelPage.id] : [])],
      });
    }
    for (const item of ui?.workspaces ?? []) add('workspace', item, '工作区');
    for (const item of ui?.views ?? []) {
      const workspaceIds = new Set(instances.filter(i => i.provider?.pluginId === item.pluginId &&
        i.provider.viewId === item.id).map(i => i.workspaceId));
      const hosts = pages.filter(page => (page.workspaceId && workspaceIds.has(page.workspaceId)) ||
        (page.pluginId === item.pluginId && page.viewId === item.id));
      add('view', item, '视图', hosts.length === 1 ? { route: hosts[0]!.route } : {});
    }
    for (const item of extensions?.components ?? []) add('component', item, item.slot);
    for (const item of panels) add('panel', item, '面板');
    // Declarations exist independently of DOM instances. Resolve parents after indexing all locations.
    const pending = new Set(controls?.entries);
    function include(control: Control) {
      if (!pending.delete(control) || control.signal.aborted) return;
      const { pluginId, locationId, generation, pageId, parentLocationId, title, type } = control;
      if (readRuntime && generations.get(pluginId) !== generation) return;
      const ancestor = parentLocationId && [...pending].find(c => c.pluginId === pluginId && c.locationId === parentLocationId);
      if (ancestor) include(ancestor);
      const list = targets.get(pluginId) ?? [];
      const parent = list.find(t => t.locationId === parentLocationId);
      const page = pageId ? pages.find(p => p.id === pageId) : undefined;
      const route = page?.route ?? parent?.route;
      const plugin = plugins.get(pluginId) ?? newPlugin(pluginId);
      const requirements = [...new Set([...(parent?.location.requirements ?? []), ...control.requirements ?? []])];
      const reason = plugin.enabled === false ? 'plugin_disabled'
        : requirements.includes('device:selected') && !selected ? 'missing_context'
        : pageId && !page || parentLocationId && !parent ? 'location_not_found'
        : route && duplicates.has(route) ? 'unavailable' : parent?.location.reason ?? unavailable(control);
      const path = [...(control.path?.length ? control.path : parent?.location.path ?? [])];
      if (page && !path.includes(page.title)) path.unshift(page.title);
      path.push(title);
      const location: PluginLocation = { pluginId, locationId, title, path, surface: 'control', controlType: type,
        ...(control.publicAnchor === true && { anchorId: control.id }),
        keywords: control.keywords ?? [], requirements, reason, available: !reason, ...(pageId && { pageId }) };
      list.push({ pluginId, locationId, generation, surface: 'control', entryId: control.id, location, control,
        ...(page && { pageOwner: page.pluginId }),
        ...(route && { route }), ...(parent && { parent }) });
      targets.set(pluginId, list);
      plugins.set(pluginId, plugin);
    }
    for (const control of pending) include(control);
    // Only host-assigned mount roots feed this index. An arbitrary navigation.bind target is never scanned.
    for (const indexed of controls?.index.entries() ?? []) {
      const { pluginId, generation, locationId, id, type, title, origin } = indexed;
      if (indexed.signal.aborted || (readRuntime && generations.get(pluginId) !== generation)) continue;
      const plugin = plugins.get(pluginId);
      if (!plugin || plugin.enabled === false) continue;
      const list = targets.get(pluginId) ?? [];
      const container = list.find(t => t.locationId === indexed.container);
      const viewId = indexed.viewId ?? (container?.surface === 'view' ? container.entryId : undefined);
      const destinations = pages.filter(p => p.pluginId === pluginId &&
        (indexed.pageId ? indexed.pageId === p.id : container?.route ? p.route === container.route :
          !viewId || p.viewId === viewId || p.id === viewId));
      const page = destinations.length === 1 ? destinations[0] : undefined;
      const route = page?.route ?? container?.route;
      const instances = liveNodes(indexed);
      const existing = list.find(t => t.locationId === locationId || t.control &&
        (instances.some(([node]) => [...controls?.bound.get(node) ?? []].some(b =>
          b.pluginId === pluginId && b.locationId === t.locationId)) ||
          t.location.title === title && t.location.controlType === type && (!route || !t.route || t.route === route)));
      if (existing) {
        if (existing.control && existing.locationId === locationId) existing.indexed = indexed;
        continue;
      }
      const mounted = instances.length > 0;
      // Use the same read-only presentation plan as reveal, including lazy tab
      // content. A hidden or disabled duplicate must not mask a usable match.
      const plans = mounted ? instances.map(([node, instance]) =>
        instance.meta.disabled ? 'disabled' : planPresentation(node, instance.root))
        : [rememberedPlan(indexed) ?? (indexed.manual ? 'manual_required' : undefined)];
      const closed = !plans.includes(undefined) && plans.some(plan => typeof plan === 'object');
      const disabled = plans.every(plan => plan === 'disabled');
      const manual = !disabled && !closed && !plans.includes(undefined);
      const reason = indexed.pageId && !page || indexed.container && !container ? 'location_not_found'
        : route && duplicates.has(route) ? 'unavailable' : container?.location.reason ??
        (disabled ? 'disabled'
          : manual ? 'manual_required' : !mounted && !route && !closed ? 'not_mounted' : null);
      const path = [...new Set([display(page?.title), container?.location.title ?? '', ...indexed.path, title].filter(Boolean))];
      const location: PluginLocation = { pluginId, locationId, title, path, surface: 'control', controlType: type,
        ...(indexed.publicAnchor && { anchorId: id }), ...(page && { pageId: page.id }), ...(viewId && { viewId }),
        keywords: [...new Set([...indexed.keywords ?? [], ...instances.flatMap(([, i]) => i.meta.keywords ?? [])])],
        description: indexed.description ?? '', priority: indexed.priority ?? 0,
        requirements: [...container?.location.requirements ?? [], ...(manual ? ['manual:open_container'] : [])],
        available: !reason, reason, mounted, precise: mounted && !manual, autoExpand: !reason && (closed || !!route),
        source: origin, confidence: mounted ? 'high' : 'medium' };
      list.push({ pluginId, generation, locationId, entryId: id, surface: 'control', location, indexed,
        ...(container?.surface === 'view' && { parent: container }),
        ...(page && { pageOwner: page.pluginId }), ...(route && { route }) });
      targets.set(pluginId, list);
    }
    for (const [id, list] of targets) targets.set(id, list.filter(t => t.control?.searchable !== false));
    // Only explicit anchors from this snapshot can be destinations. Never chain features or resolve aliases.
    const anchors = new Map<string, DirectoryTarget>();
    for (const entries of targets.values()) for (const entry of entries) {
      if (entry.location.anchorId && entry.location.reason !== 'permission_denied')
        anchors.set(entry.pluginId + ':' + entry.location.anchorId, entry);
    }
    const features = [...controls?.features ?? []].filter(f => !f.signal.aborted &&
      (!readRuntime || generations.get(f.pluginId) === f.generation));
    // 旧增强插件不需要声明 UI。用精确的扩展面所有权和服务端操作目录反向找出提供者。
    // 不读取贡献 payload，不执行操作，也不允许由展示端传入任意提供者 ID。
    for (const anchor of anchors.values()) {
      const control = anchor.control;
      if (!control) continue;
      for (const source of control.sources ?? []) {
        const providers = new Map<string, number>();
        if (source.kind === 'operation') {
          const id = operationOwners.get(source.id);
          if (id) providers.set(id, 0);
        } else {
          const definition = points?.definitions.find(d => d.id === source.id && d.version === source.version);
          if (definition?.provider?.pluginId !== anchor.pluginId || definition.provider.generation !== anchor.generation) continue;
          for (const c of points?.contributions ?? []) {
            if (c.point.id !== source.id || c.point.version !== source.version || c.state !== 'active' ||
                (c.mode === 'replace' && !c.selected)) continue;
            if (readRuntime && generations.get(c.provider.pluginId) !== c.provider.generation) continue;
            providers.set(c.provider.pluginId, c.provider.generation);
            // A pure data contribution has no mount of its own. Keep real view entries alongside the feature.
            const list = targets.get(c.provider.pluginId);
            const registration = list?.findIndex(t => !t.view && t.surface === source.id && t.locationId === 'point:' + c.id);
            if (list && registration !== undefined && registration >= 0) list.splice(registration, 1);
          }
        }
        for (const [pluginId, generation] of providers) {
          if (pluginId === anchor.pluginId || plugins.get(pluginId)?.enabled === false) continue;
          if (features.some(f => f.pluginId === pluginId && !f.signal.aborted &&
            f.targets.some(t => t.pluginId === anchor.pluginId && t.controlId === control.id))) continue;
          features.push({ pluginId, generation, source: source.kind, signal: control.signal,
            id: [source.kind, source.id, source.version].filter(Boolean).join(':'),
            title: source.title, description: control.title, keywords: source.keywords ?? [],
            targets: [{ pluginId: anchor.pluginId, controlId: control.id }] });
        }
      }
    }
    for (const feature of features) {
      const { pluginId, generation, title, id } = feature;
      if (feature.signal.aborted || (readRuntime && feature.source !== 'operation' && generations.get(pluginId) !== generation)) continue;
      const provider = plugins.get(pluginId) ?? newPlugin(pluginId);
      plugins.set(pluginId, provider);
      const list = targets.get(pluginId) ?? [];
      for (const { pluginId: targetPluginId, controlId } of feature.targets) {
        const destination = plugins.get(targetPluginId);
        const key = targetPluginId + ':' + controlId;
        const target = anchors.get(key);
        const source = target?.location;
        const reason = provider.enabled === false ? 'plugin_disabled'
          : !destination ? 'target_not_installed'
          : destination.enabled === false ? 'target_disabled'
          : !source ? generations.has(targetPluginId) ? 'anchor_not_found' : 'target_not_loaded'
          : source.reason;
        const locationId = 'feature:' + encodeURIComponent(id) + ':' + key;
        const location: PluginLocation = {
          pluginId, locationId, title, surface: 'feature',
          feature: { id, title, source: feature.source ?? 'declared', description: feature.description ?? '', providerPluginId: pluginId, targetPluginId,
            controlId, ...(source && { targetLocationId: source.locationId }) },
          path: source ? [...source.path] : [destination?.name ?? targetPluginId, title],
          keywords: [...new Set([provider.name, ...feature.keywords ?? [], source?.title ?? '', ...source?.keywords ?? []].filter(Boolean))],
          requirements: [...source?.requirements ?? []], available: !reason, reason,
          ...(source?.pageId && { pageId: source.pageId }), ...(source?.controlType && { controlType: source.controlType }),
        };
        list.push({ pluginId, generation, locationId, location, entryId: id, surface: 'feature',
          link: { feature, ...(target && { target }) } });
      }
      targets.set(pluginId, list);
    }
    const bound = new Set<string>();
    for (const [node, bindings] of controls?.bound ?? []) {
      if (node.isConnected) for (const b of bindings) bound.add(b.pluginId + ':' + b.locationId);
    }
    for (const [pluginId, entries] of targets) {
      const plugin = plugins.get(pluginId);
      for (const target of entries) {
        const location = target.location;
        const actual = target.link?.target ?? target;
        const control = actual.control;
        const source = target.link ? 'feature' : target.control ? 'registered' : location.source ?? 'entry';
        const page = pages.find(p => p.route === actual.route);
        const viewId = actual.location.viewId ?? actual.view?.viewId ?? (actual.surface === 'view' ? actual.entryId : page?.viewId);
        const pageId = actual.location.pageId ?? page?.id;
        const mounted = actual.location.mounted ?? (bound.has(actual.pluginId + ':' + actual.locationId) ||
          !!(actual.indexed && liveNodes(actual.indexed).length));
        const commands = (extensions?.commands ?? []).filter(c => c.pluginId === pluginId &&
          c.generation === target.generation && display(c.title) === location.title);
        const logicalId = pageId && ['page','sidebar','view','workspace'].includes(target.surface)
          ? pluginId + ':page:' + pageId : pluginId + ':' + target.locationId;
        target.location = { ...location, source, pluginId, logicalId, functionId: location.feature?.id ?? target.entryId,
          ...(commands.length && { keywords: [...new Set([...location.keywords ?? [], ...commands.map(c => c.id)])] }),
          providerPluginId: pluginId, targetPluginId: location.feature?.targetPluginId ?? pluginId,
          ...(plugin?.packageId && { packageId: plugin.packageId }), ...(pageId && { pageId }), ...(viewId && { viewId }),
          description: display(location.feature?.description ?? control?.description ?? location.description),
          priority: control?.priority ?? location.priority ?? 0, mounted,
          precise: actual.location.precise ?? (mounted && !!control), autoExpand: actual.location.autoExpand ?? !!(control?.present || actual.route),
          confidence: actual.location.confidence ?? (control ? 'high' : 'medium') };
      }
    }
    return { plugins, targets };
  }

  function subscribe(listener: () => void): Dispose {
    const { signal, extensions } = context;
    if (signal.aborted) return () => {};
    const releases: Dispose[] = [];
    let closed = false, queued = false;
    const notify = () => {
      if (closed || queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        if (!closed) {
          try { listener(); } catch { /* 订阅方异常不影响宿主。 */ }
        }
      });
    };
    const dispose = () => {
      if (closed) return;
      closed = true;
      signal.removeEventListener('abort', dispose);
      for (const release of releases.splice(0)) {
        try { void Promise.resolve(release()).catch(() => {}); } catch { /* 继续清理其他来源。 */ }
      }
    };
    signal.addEventListener('abort', dispose, { once: true });
    if (controls) releases.push(controls.subscribe(notify));
    try {
      if (extensions) {
        for (const name of ['host.browser-plugins.changed', 'host.server-plugins.changed', 'host.plugins.changed', 'host.ui-directory.changed', 'host.commands.changed'])
          releases.push(extensions.subscribeEvent(name, notify));
      }
      if (context.ui) releases.push(context.ui.subscribe(notify));
      if (context.devices) releases.push(context.devices.subscribe(notify));
      if (extensions?.points) releases.push(extensions.points.subscribe(notify));
      if (extensions?.surfaces) releases.push(extensions.surfaces.subscribe(notify));
    } catch (error) { dispose(); throw error; }
    return dispose;
  }

  return {
    plugins: {
      version: 1, featureIndex: 1, subscribe,
      async list(): Promise<readonly DirectoryPlugin[]> {
        const { plugins, targets } = await snapshot();
        return [...plugins.values()].map(plugin => ({
          ...plugin, locations: (targets.get(plugin.pluginId) ?? []).filter(t => t.location.reason !== 'permission_denied')
            .sort((a, b) => (b.location.priority ?? 0) - (a.location.priority ?? 0) ||
              Number(!!(b.control || b.link || b.indexed)) - Number(!!(a.control || a.link || a.indexed))).map(target => target.location),
        }));
      },
    },
    async resolve(pluginId, locationId) {
      const entries = (await snapshot()).targets.get(pluginId) ?? [];
      return locationId === undefined ? entries.filter(item => item.location.reason !== 'permission_denied')
        : entries.filter(item => item.locationId === locationId);
    },
  };
}
