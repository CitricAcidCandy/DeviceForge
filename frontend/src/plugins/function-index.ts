import type { StaticControl } from '../plugin-sdk/index.ts';
import { controlSelector, describeControl, virtualViewport } from './control-semantics.ts';
import { composedParent, containsOpenNode, foreignRoot, registerMount, watchOpenTrees } from './control-shadow.ts';
export { composedParent } from './control-shadow.ts';
import { display } from './plugin-directory-inventory.ts';
import { cleanHint, forgetCatalog, maxCatalogHints, openCatalog, type FunctionCatalogSource, type CatalogHint } from './function-catalog.ts';

type Meta = Exclude<ReturnType<typeof describeControl>, string>;
type Instance = { root: HTMLElement; meta: Meta; signal: AbortSignal };
export type IndexedControl = StaticControl & { title: string;
  pluginId: string; generation: number; locationId: string; signal: AbortSignal;
  origin: 'static' | 'automatic'; container?: string; path: string[];
  candidate?: boolean; semanticId?: string;
  nodes: Map<HTMLElement, Instance>; manual: boolean;
};
export type ObserveRoot = (root: HTMLElement, pluginId: string, generation: number,
  container: string, signal: AbortSignal) => void;
function metrics() {
  return {
    cache: { source: 'none', status: 'disabled', savedAt: null as number | null, count: 0 },
    scan: { status: 'idle', runs: 0, found: 0, accepted: 0 },
  };
}
type Mount = { root: HTMLElement; container: string; signal: AbortSignal; viewports: Set<HTMLElement> };
type State = {
  source?: FunctionCatalogSource;
  task?: AbortController;
  metrics: ReturnType<typeof metrics>;
  hints: Map<string, IndexedControl>; remember?: (item: IndexedControl, container: string) => void;
  generation: number; signal: AbortSignal; items: Map<string, IndexedControl>;
  mounts: Set<Mount>;
  stats: Set<Map<string, number>>; close: Set<() => void>; refresh: Set<() => void>;
};
// Never persist positions or retain a detached viewport. A cold candidate may
// search a unique list; an observed non-list control must not start doing so.
const scopes = new WeakMap<IndexedControl, WeakRef<State>>();
const positions = new WeakMap<IndexedControl, { viewport: WeakRef<HTMLElement>; container: string; top: number } | null>();
function addItem(state: State, item: IndexedControl) {
  state.items.set(item.id, item);
  scopes.set(item, new WeakRef(state));
}
export function virtualScope(item: IndexedControl) {
  const state = scopes.get(item)?.deref(), position = positions.get(item);
  if (!state || state.signal.aborted || state.items.get(item.id) !== item || position === null ||
      (!position && item.origin !== 'static')) return;
  const container = position?.container ?? item.container;
  const mounts = [...state.mounts].filter(m => !m.signal.aborted && m.root.isConnected &&
    (!container || sameContainer(container, m.container)));
  const known = position?.viewport.deref();
  if (known?.isConnected) {
    const mount = mounts.find(m => m.viewports.has(known));
    if (mount) return { mount, viewport: known, top: position?.top };
    return;
  }
  const mount = mounts.length === 1 ? mounts[0] : undefined;
  if (!mount || mount.viewports.size !== 1) return;
  return { mount, viewport: [...mount.viewports][0]!, top: position?.top };
}
const valid = (id: unknown): id is string => typeof id === 'string' && /^[\w.-]{1,180}$/.test(id);
// workspace-mounts binds both view:<id> and page:<id> on the same root.
function sameContainer(expected: string, actual: string) {
  return expected === actual || (actual.startsWith('view:') && expected === 'page:' + actual.slice(5));
}
function owned(node: HTMLElement, root: HTMLElement) {
  if (!containsOpenNode(root, node)) return false;
  for (let el: HTMLElement | null = node; el; el = composedParent(el)) {
    if (el.getAttribute('data-df-search')?.trim() === 'off') return false;
    if (el === root) return true;
    if (foreignRoot(el)) return false;
  }
  return false;
}
// IDs use semantic context, not element order, CSS or a translated DOM selector.
function identity(parts: string[]) {
  let a = 2166136261, b = 5381;
  for (const c of JSON.stringify(parts)) {
    const n = c.codePointAt(0) ?? 0;
    a = Math.imul(a ^ n, 16777619);
    b = Math.imul(b, 33) ^ n;
  }
  return 'auto.' + (a >>> 0).toString(36) + '.' + (b >>> 0).toString(36);
}
export function liveNodes(item: IndexedControl) {
  const live: [HTMLElement, Instance][] = [];
  for (const [node, instance] of item.nodes) {
    if (item.signal.aborted || instance.signal.aborted || !node.isConnected || !owned(node, instance.root)) continue;
    // DOM recycling can precede the batched observer. Compare with the last
    // actual caption, not a static declaration's potentially longer title.
    const meta = describeControl(node, instance.root, (type, title) => item.type === type && item.title === title);
    if (typeof meta === 'string' || meta.title !== instance.meta.title ||
        meta.type !== instance.meta.type || meta.id !== instance.meta.id) continue;
    live.push([node, { ...instance, meta }]);
  }
  return live;
}

export function createFunctionIndex(notify: () => void, remember?: (items: IndexedControl[]) => void) {
  const states = new Map<string, State>();
  function start(pluginId: string, generation: number, signal: AbortSignal, declarations?: readonly StaticControl[]) {
    const state: State = { generation, signal, items: new Map(), hints: new Map(), mounts: new Set(),
      stats: new Set(), close: new Set(), refresh: new Set(), metrics: metrics() };
    if (signal.aborted) return;
    const old = states.get(pluginId);
    old?.task?.abort();
    states.set(pluginId, state);
    if (old) for (const close of old.close) close();
    signal.addEventListener('abort', () => {
      state.task?.abort();
      for (const close of state.close) close();
      if (states.get(pluginId) === state) { states.delete(pluginId); notify(); }
    }, { once: true });
    if (Array.isArray(declarations)) for (const declaration of declarations.slice(0, 500) as StaticControl[]) {
      if (!declaration || !valid(declaration.id) || state.items.has(declaration.id)) continue;
      const { id, viewId, pageId } = declaration;
      const title = display(declaration.title), type = display(declaration.type);
      if (!title || !type || (viewId && !valid(viewId)) || (pageId && !valid(pageId))) continue;
      const container = viewId ? 'view:' + viewId : pageId ? 'page:' + pageId : '';
      addItem(state, { id, title, type, pluginId, generation, signal, origin: 'static',
        locationId: 'control:' + id, manual: false, nodes: new Map(), publicAnchor: declaration.publicAnchor === true,
        ...(container && { container }), ...(pageId && { pageId }), ...(viewId && { viewId }),
        path: [display(declaration.group)].filter(Boolean), description: display(declaration.description),
        keywords: Array.isArray(declaration.keywords) ? declaration.keywords.slice(0, 32).map(display).filter(Boolean) : [],
        priority: Number.isFinite(declaration.priority) ? Number(declaration.priority) : 0 });
    }
    notify();
  }
  function indexPackage(pluginId: string, generation: number, source: FunctionCatalogSource) {
    const state = states.get(pluginId);
    if (!state || state.generation !== generation || state.signal.aborted) return;
    // Snapshot the loader's getters before a subsequent hot update replaces them.
    state.source = { revision: source.revision, discoverControls: source.discoverControls,
      ...(source.staticControls && { staticControls: source.staticControls }) };
    void discover(pluginId, state, state.source, false);
  }
  async function rebuild(pluginId: string): Promise<boolean> {
    const state = states.get(pluginId);
    if (!state?.source || state.signal.aborted) return false;
    return discover(pluginId, state, state.source, true);
  }
  async function discover(pluginId: string, state: State, source: FunctionCatalogSource, force: boolean) {
    state.task?.abort();
    const task = state.task = new AbortController();
    const active = () => !task.signal.aborted && !state.signal.aborted && states.get(pluginId) === state;
    const runs = state.metrics.scan.runs;
    const { cache, scan } = state.metrics = metrics();
    scan.runs = runs;
    delete state.remember;
    // Drop only derived candidates. Rebind their mounted nodes through the normal
    // ownership/privacy checks; never promote their old metadata into declarations.
    const reset = force || state.hints.size > 0;
    state.hints.clear();
    if (reset) {
      for (const [id, item] of state.items) {
        if (item.candidate || (item.origin === 'automatic' && !liveNodes(item).length)) state.items.delete(id);
      }
      for (const refresh of state.refresh) refresh();
    }
    if (!active()) return false;
    if (force) {
      cache.status = 'clearing';
      notify();
      await forgetCatalog(pluginId);
      if (!active()) return false;
    }
    const storage = openCatalog(pluginId, source.revision, active);
    const valid = () => active() && (!storage || storage.valid());
    try {
      if (storage) cache.status = 'reading';
      const hit = storage?.read ? await storage.read : storage?.fallback;
      if (!valid()) return false;
      let entries: readonly CatalogHint[];
      if (hit && !force) {
        entries = hit.items;
        Object.assign(cache, { source: hit.source, status: 'hit', savedAt: hit.savedAt, count: entries.length });
        scan.status = 'cached';
      } else {
        if (storage) cache.status = 'miss';
        if (!source.staticControls && !source.discoverControls) { notify(); return false; }
        scan.status = 'scanning';
        scan.runs++;
        notify();
        const items = source.discoverControls && (force || !source.staticControls)
          ? await source.discoverControls(task.signal) : source.staticControls ?? [];
        if (!valid()) return false;
        scan.found = items.length;
        entries = items.slice(0, maxCatalogHints).map(({ id, title, type, keywords, viewId, pageId }) =>
          ({ title, type, ...(keywords && { keywords }), ...(!id.startsWith('static.') && { semanticId: id }),
            ...(viewId ? { container: 'view:' + viewId } : pageId ? { container: 'page:' + pageId } : {}) }));
      }
      const hints = new Map<string, CatalogHint>();
      const existing = new Map([...state.items.values()].map(i => [i.type + ':' + i.title, i]));
      for (const entry of entries.slice(0, maxCatalogHints).flatMap(cleanHint)) {
        const { type, title } = entry;
        const key = entry.semanticId ? 'id:' + entry.semanticId : type + ':' + title;
        if (hints.has(key)) continue;
        const previous = entry.semanticId ? state.items.get(entry.semanticId) : existing.get(key);
        if (previous && (previous.title !== title || previous.type !== type)) continue;
        if (previous && previous.origin === 'static') continue;
        const id = entry.semanticId ?? identity([pluginId, 'candidate', type, title]);
        if (state.items.has(id) && previous?.id !== id) continue;
        if (previous?.origin === 'automatic' && (entry.semanticId || !previous.nodes.size)) {
          state.items.delete(previous.id);
        }
        hints.set(key, entry);
        const item: IndexedControl = { ...entry, id, pluginId, generation: state.generation, signal: state.signal,
          origin: 'static', candidate: true, locationId: 'control:' + id, manual: false, path: [], nodes: new Map() };
        addItem(state, item);
        state.hints.set(key, item);
      }
      const fresh = !hit || force;
      if (fresh) { scan.accepted = hints.size; scan.status = 'complete'; }
      const savedAt = fresh ? Date.now() : hit.savedAt;
      let dirty = fresh && hints.size > 0, refreshing = true;
      const save = async () => {
        if (!valid() || !storage || !dirty) return;
        dirty = false;
        const ok = await storage.save([...hints.values()], savedAt);
        if (!valid()) return;
        if (!ok) cache.status = 'unavailable';
        else {
          if (fresh) cache.status = 'saved';
          cache.savedAt = savedAt;
          cache.count = hints.size;
        }
        notify();
      };
      if (storage) state.remember = (item, container) => {
        const entry = hints.get(item.semanticId ? 'id:' + item.semanticId : item.type + ':' + item.title);
        if (!entry || entry.container === container || !valid()) return;
        entry.container = container;
        if (!dirty && !refreshing) queueMicrotask(() => { void save(); });
        dirty = true;
      };
      if (state.hints.size) for (const refresh of state.refresh) refresh();
      refreshing = false;
      notify();
      if (dirty && storage) await save();
      return valid();
    } catch {
      if (valid()) { scan.status = 'failed'; notify(); }
      return false;
    }
  }
  const observe: ObserveRoot = (root, pluginId, generation, container, signal) => {
    const state = states.get(pluginId);
    const Observer = root.ownerDocument.defaultView?.MutationObserver;
    if (!state || state.generation !== generation || signal.aborted || !Observer ||
        root === root.ownerDocument.body || root === root.ownerDocument.documentElement) return;
    const viewports = new Set<HTMLElement>();
    const mount = { root, container, signal, viewports };
    const touched = new Set<IndexedControl>();
    state.mounts.add(mount);
    const stats = new Map<string, number>();
    state.stats.add(stats);
    const nodes = new Map<HTMLElement, IndexedControl>();
    const skipped = new Map<HTMLElement, string>();
    const declarations = [...state.items.values()].filter(i => i.origin === 'static' && !i.candidate &&
      (!i.container || i.container === container || (container.startsWith('view:') && i.pageId === container.slice(5))));
    const pending = new Set<HTMLElement>();
    let closed = false;
    let prune = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function forget(node: HTMLElement, purge: boolean) {
      const item = nodes.get(node);
      if (item) {
        nodes.delete(node);
        if (item.nodes.get(node)?.root === root) item.nodes.delete(node);
        if (!closed && item.nodes.size) touched.add(item);
        if (purge && !item.nodes.size && item.origin === 'automatic' && state?.items.get(item.id) === item) state.items.delete(item.id);
      }
      skipped.delete(node);
    }
    function scan(node: HTMLElement) {
      if (!state || !owned(node, root)) return;
      const meta = describeControl(node, root, (type, title) => state.hints.has(type + ':' + title) ||
        declarations.some(i => i.type === type && i.title === title));
      if (typeof meta === 'string') {
        forget(node, true);
        skipped.set(node, meta);
        return;
      }
      const explicit = valid(meta.id) ? meta.id : '';
      const same = declarations.filter(i => explicit ? i.id === explicit : i.title === meta.title && i.type === meta.type);
      const key = explicit ? 'id:' + explicit : meta.type + ':' + meta.title;
      const hint = state.hints.get(key);
      const declaration = same.length === 1 ? same[0] : hint && hint.type === meta.type && hint.title === meta.title &&
        (!hint.container || sameContainer(hint.container, container)) ? hint : undefined;
      if (hint && hint === declaration) {
        hint.container = container;
        hint.path = meta.path;
        state.remember?.(hint, container);
      }
      const id = declaration?.id ?? (explicit || identity([pluginId, container, ...meta.path, meta.type, meta.title]));
      const previous = nodes.get(node);
      if (previous && previous.id !== id) forget(node, !positions.get(previous) || !!previous.publicAnchor);
      skipped.delete(node);
      let item = state.items.get(id);
      if (item && item.origin === 'static' && item !== declaration) {
        forget(node, true);
        skipped.set(node, 'identity_mismatch');
        return;
      }
      if (!item) {
        if (state.items.size >= 1000 + state.hints.size) { skipped.set(node, 'capacity'); return; }
        item = { ...meta, id, pluginId, generation, signal: state.signal, container, origin: 'automatic',
          publicAnchor: !!explicit && meta.publicAnchor === true, nodes: new Map(),
          locationId: 'control:' + id, manual: false };
        addItem(state, item);
      }
      if ((item.origin === 'automatic' || item.candidate) && explicit) {
        Object.assign(item, { title: meta.title, type: meta.type, path: meta.path,
          ...(!item.candidate && { keywords: meta.keywords }),
          description: meta.description ?? '', priority: meta.priority ?? 0, publicAnchor: meta.publicAnchor === true });
      }
      item.manual = !!meta.manual;
      for (let el: HTMLElement | null = node; el && !item.manual; el = composedParent(el)) {
        item.manual = el.matches('[role="dialog"],dialog,[role="menu"],[role="tabpanel"],[popover]');
        if (el === root) break;
      }
      item.nodes.set(node, { root, meta, signal });
      nodes.set(node, item);
      touched.add(item);
    }
    function flush() {
      timer = undefined;
      if (closed || signal.aborted) return;
      let changed = false;
      if (prune) { trees.prune(); prune = false; }
      for (const viewport of viewports) {
        if (!owned(viewport, root) || !virtualViewport(viewport)) { viewports.delete(viewport); changed = true; }
      }
      if (owned(root, root) && virtualViewport(root) && !viewports.has(root)) { viewports.add(root); changed = true; }
      for (const node of [...nodes.keys(), ...skipped.keys()]) {
        if (!owned(node, root)) { forget(node, containsOpenNode(root, node)); changed = true; }
      }
      for (const area of pending) {
        if (!owned(area, root)) continue;
        let covered = false;
        for (let el = area; el !== root && !el.assignedSlot;) {
          const parent = composedParent(el);
          if (!parent) break;
          if (pending.has(parent)) { covered = true; break; }
          el = parent;
        }
        if (covered || (area !== root && pending.has(root))) continue;
        trees.visit(area, node => {
          if (virtualViewport(node) && !viewports.has(node)) { viewports.add(node); changed = true; }
          if (nodes.has(node) || skipped.has(node) || node.matches(controlSelector)) {
            scan(node); changed = true;
          }
        });
      }
      pending.clear();
      for (const item of touched) {
        if (!item.nodes.size) continue;
        positions.set(item, null);
        if (item.nodes.size !== 1 || !viewports.size) continue;
        const [node, instance] = [...item.nodes][0]!;
        if (instance.root !== root) continue;
        for (let el = composedParent(node); el; el = composedParent(el)) {
          if (viewports.has(el)) {
            positions.set(item, { viewport: new WeakRef(el), container, top: el.scrollTop });
            break;
          }
          if (el === root) break;
        }
      }
      if (touched.size) remember?.([...touched]);
      touched.clear();
      stats.clear();
      for (const reason of skipped.values()) stats.set(reason, (stats.get(reason) ?? 0) + 1);
      if (changed) notify();
    }
    function enqueue(area: HTMLElement) {
      if (closed) return;
      pending.add(area);
      if (timer === undefined) timer = setTimeout(flush, 60);
    }
    const unregister = registerMount(root, () => { prune = true; enqueue(root); });
    const trees = watchOpenTrees(root, Observer, records => {
      for (const change of records) {
        const target = change.target.nodeType === 11 ? (change.target as ShadowRoot).host as HTMLElement
          : change.target.nodeType === 1 ? change.target as HTMLElement : change.target.parentElement;
        if (change.removedNodes.length) prune = true;
        if (change.attributeName && ['data-df-search', 'data-deviceforge-plugin', 'data-host-surface-overlay',
          'slot', 'name', 'id', 'for'].includes(change.attributeName)) {
          prune = true;
          enqueue(root);
          continue;
        }
        if (!target || !owned(target, root)) continue;
        const control = target.closest<HTMLElement>(controlSelector);
        if (control && owned(control, root)) enqueue(control);
        if (change.type === 'attributes') enqueue(target);
        for (const child of change.addedNodes)
          if (child.nodeType === 1) enqueue(child as HTMLElement);
        const scope = target.getRootNode() === root.getRootNode() ? root : target.getRootNode() as ShadowRoot;
        if (target.closest('label,legend,h1,h2,h3,h4,h5,h6,[role="heading"]') ||
          (target.closest('[id]') && scope.querySelector('[aria-labelledby]')) ||
          [...change.addedNodes, ...change.removedNodes].some(child =>
            child.nodeType === 1 && (child as Element).matches('label,legend,[id]'))) enqueue(root);
      }
      if (prune && timer === undefined) timer = setTimeout(flush, 60);
    }, enqueue, host => owned(host, root));
    const refresh = () => {
      clearTimeout(timer);
      pending.add(root);
      flush();
    };
    state.refresh.add(refresh);
    const close = () => {
      if (closed) return;
      closed = true;
      signal.removeEventListener('abort', close);
      trees.close();
      unregister();
      clearTimeout(timer);
      state.close.delete(close);
      state.refresh.delete(refresh);
      state.stats.delete(stats);
      state.mounts.delete(mount);
      for (const node of nodes.keys()) forget(node, false);
      skipped.clear(); pending.clear(); touched.clear(); viewports.clear();
      if (!state.signal.aborted) notify();
    };
    state.close.add(close);
    signal.addEventListener('abort', close, { once: true });
    pending.add(root);
    flush();
  };
  return {
    start, observe, indexPackage, rebuild,
    // 自动索引在最后一个节点卸载时会删除条目。只允许同代、同容器和同语义重建，
    // 不保留旧 DOM，也不能让新条目继承已撤销的公开锚点授权。
    current(item: IndexedControl) {
      const found = states.get(item.pluginId)?.items.get(item.id);
      if (found === item) return found;
      if (found && found.signal === item.signal && found.generation === item.generation &&
          found.container === item.container && found.type === item.type && found.title === item.title &&
          found.publicAnchor === item.publicAnchor && found.origin === item.origin) return found;
    },
    observing(item: IndexedControl, container?: string) {
      const state = states.get(item.pluginId);
      if (!container || !state || state.items.get(item.id) !== item || state.signal.aborted) return false;
      for (const mount of state.mounts) {
        if (!mount.signal.aborted && mount.root.isConnected && sameContainer(container, mount.container)) return true;
      }
      return false;
    },
    entries: () => [...states.values()].flatMap(state => [...state.items.values()]),
    diagnostics(id: string) {
      const excluded: Record<string, number> = {};
      const state = states.get(id);
      if (state) for (const stats of state.stats) for (const [key, count] of stats) excluded[key] = (excluded[key] ?? 0) + count;
      const merged = [...state?.items.values() ?? []].filter(i => i.nodes.size > 1)
        .map(i => ({ locationId: i.locationId, count: i.nodes.size }));
      const { cache, scan } = state?.metrics ?? metrics();
      return { excluded, merged, scan: { ...scan },
        cache: { ...cache, ageMs: cache.savedAt === null ? null : Math.max(0, Date.now() - cache.savedAt) } };
    },
    clear() {
      for (const state of states.values()) {
        state.task?.abort();
        for (const close of state.close) close();
      }
      states.clear();
    },
  };
}
