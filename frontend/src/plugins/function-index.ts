import type { StaticControl } from '../plugin-sdk/index.ts';
import { controlSelector, describeControl } from './control-semantics.ts';
import { display } from './plugin-directory-inventory.ts';

type Meta = Exclude<ReturnType<typeof describeControl>, string>;
type Instance = { root: HTMLElement; meta: Meta; signal: AbortSignal };
export type IndexedControl = StaticControl & { title: string;
  pluginId: string; generation: number; locationId: string; signal: AbortSignal;
  origin: 'static' | 'automatic'; container?: string; path: string[];
  nodes: Map<HTMLElement, Instance>; manual: boolean;
};
export type ObserveRoot = (root: HTMLElement, pluginId: string, generation: number,
  container: string, signal: AbortSignal) => void;
type State = {
  generation: number; signal: AbortSignal; items: Map<string, IndexedControl>;
  stats: Set<Map<string, number>>; close: Set<() => void>;
};
const valid = (id: unknown): id is string => typeof id === 'string' && /^[\w.-]{1,180}$/.test(id);
const roots = new WeakSet<HTMLElement>();
function owned(node: HTMLElement, root: HTMLElement) {
  for (let el: HTMLElement | null = node; el; el = el.parentElement) {
    if (el === root) return true;
    if (roots.has(el) || el.hasAttribute('data-deviceforge-plugin') || el.hasAttribute('data-host-surface-overlay')) return false;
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
  return [...item.nodes].filter(([node, instance]) => !instance.signal.aborted &&
    node.isConnected && owned(node, instance.root) && !node.closest('[data-df-search="off"]'));
}

export function createFunctionIndex(notify: () => void) {
  const states = new Map<string, State>();
  function start(pluginId: string, generation: number, signal: AbortSignal, declarations?: readonly StaticControl[]) {
    const state: State = { generation, signal, items: new Map(), stats: new Set(), close: new Set() };
    if (signal.aborted) return;
    states.set(pluginId, state);
    signal.addEventListener('abort', () => {
      for (const close of state.close) close();
      if (states.get(pluginId) === state) { states.delete(pluginId); notify(); }
    }, { once: true });
    if (Array.isArray(declarations)) for (const declaration of declarations.slice(0, 500) as StaticControl[]) {
      if (!declaration || !valid(declaration.id) || state.items.has(declaration.id)) continue;
      const { id, viewId, pageId } = declaration;
      const title = display(declaration.title), type = display(declaration.type);
      if (!title || !type || (viewId && !valid(viewId)) || (pageId && !valid(pageId))) continue;
      const container = viewId ? 'view:' + viewId : pageId ? 'page:' + pageId : '';
      state.items.set(id, { id, title, type, pluginId, generation, signal, origin: 'static',
        locationId: 'control:' + id, manual: false, nodes: new Map(), publicAnchor: declaration.publicAnchor === true,
        ...(container && { container }), ...(pageId && { pageId }), ...(viewId && { viewId }),
        path: [display(declaration.group)].filter(Boolean), description: display(declaration.description),
        keywords: Array.isArray(declaration.keywords) ? declaration.keywords.slice(0, 32).map(display).filter(Boolean) : [],
        priority: Number.isFinite(declaration.priority) ? Number(declaration.priority) : 0 });
    }
    notify();
  }
  const observe: ObserveRoot = (root, pluginId, generation, container, signal) => {
    const state = states.get(pluginId);
    const Observer = root.ownerDocument.defaultView?.MutationObserver;
    if (!state || state.generation !== generation || signal.aborted || !Observer) return;
    roots.add(root);
    const stats = new Map<string, number>();
    state.stats.add(stats);
    const nodes = new Map<HTMLElement, IndexedControl>();
    const skipped = new Map<HTMLElement, string>();
    const declarations = [...state.items.values()].filter(i => i.origin === 'static' &&
      (!i.container || i.container === container || (container.startsWith('view:') && i.pageId === container.slice(5))));
    const pending = new Set<HTMLElement>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    function forget(node: HTMLElement, purge: boolean) {
      const item = nodes.get(node);
      if (item) {
        nodes.delete(node);
        item.nodes.delete(node);
        if (purge && !item.nodes.size && item.origin === 'automatic') state?.items.delete(item.id);
      }
      skipped.delete(node);
    }
    function scan(node: HTMLElement) {
      if (!state || !owned(node, root)) return;
      const meta = describeControl(node, root);
      if (typeof meta === 'string') {
        forget(node, true);
        skipped.set(node, meta);
        return;
      }
      const explicit = valid(meta.id) ? meta.id : '';
      const same = declarations.filter(i => explicit ? i.id === explicit : i.title === meta.title && i.type === meta.type);
      const declaration = same.length === 1 ? same[0] : undefined;
      const id = declaration?.id ?? (explicit || identity([pluginId, container, ...meta.path, meta.type, meta.title]));
      const previous = nodes.get(node);
      if (previous && previous.id !== id) forget(node, true);
      skipped.delete(node);
      let item = state.items.get(id);
      if (item && item.origin === 'static' && item !== declaration) return;
      if (!item) {
        if (state.items.size >= 1000) { skipped.set(node, 'capacity'); return; }
        item = { ...meta, id, pluginId, generation, signal: state.signal, container, origin: 'automatic',
          publicAnchor: !!explicit && meta.publicAnchor === true, nodes: new Map(),
          locationId: 'control:' + id, manual: false };
        state.items.set(id, item);
      }
      if (item.origin === 'automatic' && explicit) {
        item.title = meta.title;
        item.path = meta.path;
      }
      item.manual = !!meta.manual || !!node.closest('[role="dialog"],dialog,[role="menu"],[role="tabpanel"],[popover]');
      item.nodes.set(node, { root, meta, signal });
      nodes.set(node, item);
    }
    function flush() {
      timer = undefined;
      if (signal.aborted) return;
      let changed = false;
      for (const node of [...nodes.keys(), ...skipped.keys()]) {
        if (!owned(node, root)) { forget(node, false); changed = true; }
      }
      for (const area of pending) {
        if (!owned(area, root)) continue;
        let covered = false;
        for (let parent = area.parentElement; parent; parent = parent.parentElement)
          if (pending.has(parent)) { covered = true; break; }
        if (covered) continue;
        if (area !== root && (nodes.has(area) || area.matches(controlSelector))) {
          scan(area); changed = true;
        }
        for (const node of area.querySelectorAll<HTMLElement>(controlSelector)) {
          if (owned(node, root)) { scan(node); changed = true; }
        }
      }
      pending.clear();
      stats.clear();
      for (const reason of skipped.values()) stats.set(reason, (stats.get(reason) ?? 0) + 1);
      if (changed) notify();
    }
    const observer = new Observer(records => {
      for (const change of records) {
        const target = change.target.nodeType === 1 ? change.target as HTMLElement : change.target.parentElement;
        if (!target || !owned(target, root)) continue;
        const control = target.closest<HTMLElement>(controlSelector);
        if (control && owned(control, root)) pending.add(control);
        if (change.type === 'attributes') pending.add(target);
        for (const child of change.addedNodes)
          if (child.nodeType === 1) pending.add(child as HTMLElement);
        if (target.closest('label,legend,h1,h2,h3,h4,h5,h6,[role="heading"]') ||
          (target.id && root.querySelector('[aria-labelledby]'))) pending.add(root);
      }
      if (timer === undefined && (pending.size || records.some(record => record.removedNodes.length)))
        timer = setTimeout(flush, 60);
    });
    const close = () => {
      observer.disconnect();
      clearTimeout(timer);
      state.close.delete(close);
      state.stats.delete(stats);
      for (const node of nodes.keys()) forget(node, false);
      skipped.clear(); pending.clear();
      if (!state.signal.aborted) notify();
    };
    state.close.add(close);
    signal.addEventListener('abort', close, { once: true });
    pending.add(root);
    flush();
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['hidden', 'disabled', 'aria-hidden', 'aria-disabled', 'role', 'aria-label', 'aria-labelledby',
        'title', 'placeholder', 'type', 'open', 'inert', 'data-df-search', 'data-df-control-id', 'data-df-title',
        'data-df-group', 'data-df-keywords', 'data-df-description', 'data-df-priority', 'data-df-public'] });
  };
  return {
    start, observe,
    entries: () => [...states.values()].flatMap(state => [...state.items.values()]),
    diagnostics(id: string) {
      const excluded: Record<string, number> = {};
      const state = states.get(id);
      if (state) for (const stats of state.stats) for (const [key, count] of stats) excluded[key] = (excluded[key] ?? 0) + count;
      const merged = [...state?.items.values() ?? []].filter(i => i.nodes.size > 1)
        .map(i => ({ locationId: i.locationId, count: i.nodes.size }));
      return { excluded, merged };
    },
    clear() { for (const state of states.values()) for (const close of state.close) close(); states.clear(); },
  };
}
