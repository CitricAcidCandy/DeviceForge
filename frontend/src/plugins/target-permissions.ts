import type { PermissionAccess, PermissionDuration, TargetPermission } from '../plugin-sdk/index.ts';
import type { createPluginDirectory } from './plugin-directory.ts';
import { locationError } from './location-highlight.ts';

type Owner = { generation: number; signal: AbortSignal; revision?: string | undefined };
type Target = { consumer: string; pluginId: string; locationId: string };
type Decision = PermissionDuration | 'denied';
type Prompt = Target & { title: string; persistent: boolean; choose(value: Decision): void };
type Row = Target & { duration: PermissionDuration; used: number; revoke(): void };
type Grant = Row & { controller: AbortController; consumed: boolean };
const prefix = 'deviceforge:target-grant:1:';
const listeners = new Set<() => void>();
const sources = new Set<() => Row[]>();
let revision = 0;
let prompt: Prompt | undefined;
function publish() { revision++; for (const fn of listeners) fn(); }
// Internal host UI only. No plugin-facing API may approve another plugin's request.
export const permissionPanel = {
  subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  snapshot: () => revision,
  current: () => prompt,
  rows: () => [...sources].flatMap(list => list()),
};
function ask(target: Target, title: string, persistent: boolean, lifetime: AbortSignal): Promise<Decision> {
  if (prompt || !listeners.size || lifetime.aborted) return Promise.resolve('denied');
  return new Promise(resolve => {
    const cancel = () => choose('denied');
    const timer = setTimeout(cancel, 30_000);
    function choose(value: Decision) {
      if (prompt?.choose !== choose) return;
      clearTimeout(timer); lifetime.removeEventListener('abort', cancel);
      prompt = undefined; publish(); resolve(value);
    }
    lifetime.addEventListener('abort', cancel, { once: true });
    prompt = { ...target, title, persistent, choose }; publish();
  });
}
function storage() { try { return window.localStorage; } catch { return undefined; } }
const validRevision = (v?: string): v is string => !!v && /^[0-9a-f]{64}$/.test(v);
export function createTargetPermissions(owner: (id: string) => Owner | undefined) {
  const grants = new Map<string, Grant>();
  const lifetime = new AbortController();
  function describe(target: Target) {
    const { consumer, pluginId, locationId } = target;
    const a = owner(consumer), b = owner(pluginId);
    if (!a || !b || a.signal.aborted || b.signal.aborted || lifetime.signal.aborted) return;
    const persistent = validRevision(a.revision) && validRevision(b.revision) && !!storage();
    const key = prefix + JSON.stringify([consumer, pluginId, locationId, persistent ? a.revision : a.generation, persistent ? b.revision : b.generation]);
    return { key, persistent, a, b };
  }
  function drop(key: string) {
    const previous = grants.get(key);
    if (previous) { grants.delete(key); previous.controller.abort(); publish(); }
  }
  function revoke(key: string) {
    try { storage()?.removeItem(key); } finally { drop(key); publish(); }
  }
  function install(target: Target, key: string, duration: PermissionDuration, used = 0) {
    drop(key);
    const grant: Grant = { ...target, duration, controller: new AbortController(), consumed: false, used, revoke: () => revoke(key) };
    grants.set(key, grant); publish(); return grant;
  }
  function saved(key: string) {
    try { const value = storage()?.getItem(key); return value && /^\d{1,16}$/.test(value) ? Number(value) : undefined; }
    catch { return undefined; }
  }
  function find(target: Target) {
    const info = describe(target);
    if (!info) return;
    const grant = grants.get(info.key);
    if (grant?.consumed) return;
    if (grant && grant.duration !== 'always') return grant;
    if (!info.persistent) return;
    const used = saved(info.key);
    if (used === undefined) { drop(info.key); return; }
    return grant ?? install(target, info.key, 'always', used);
  }
  function rows() {
    const result: Row[] = [...grants.values()];
    // Revocation remains possible even after a plugin was uninstalled or its revision changed.
    try {
      const store = storage();
      if (store) for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (!key?.startsWith(prefix) || grants.has(key) || key.length > 2500) continue;
        const used = saved(key);
        if (used === undefined) continue;
        try {
          const tuple = JSON.parse(key.slice(prefix.length));
          if (!Array.isArray(tuple) || tuple.length !== 5 || !tuple.every(v => typeof v === 'string')) continue;
          const [consumer, pluginId, locationId] = tuple as [string, string, string, string, string];
          result.push({ consumer, pluginId, locationId, duration: 'always', used, revoke: () => revoke(key) });
        } catch { /* Ignore malformed keys. */ }
      }
    } catch { /* Persistence disabled. */ }
    return result;
  }
  sources.add(rows);
  function changed(event: StorageEvent) {
    if (event.key !== null && !event.key.startsWith(prefix)) return;
    for (const [key,g] of grants) if (g.duration === 'always' && (event.key === null || (key === event.key && event.newValue === null))) drop(key);
    publish();
  }
  if (typeof window !== 'undefined') window.addEventListener?.('storage', changed);
  function scope(consumer: string, signal: AbortSignal, directory: ReturnType<typeof createPluginDirectory>): PermissionAccess {
    function parse(permission: TargetPermission) {
      signal.throwIfAborted();
      const {pluginId, locationId} = permission?.scope ?? {};
      if (permission?.capability !== 'navigation.geometry' || typeof pluginId !== 'string' || typeof locationId !== 'string' ||
          !pluginId || !locationId || locationId.length > 1000 || pluginId.length > 100) throw locationError('invalid_options');
      return { consumer, pluginId, locationId };
    }
    return Object.freeze<PermissionAccess>({ version: 1,
      query(p) { return find(parse(p))?.duration ?? 'denied'; },
      revoke(p) { const info = describe(parse(p)); if (info) revoke(info.key); },
      async request(p) {
        const target = parse(p);
        const existing = find(target);
        if (existing) return existing.duration;
        const info = describe(target);
        if (!info || !globalThis.navigator?.userActivation?.isActive || prompt) return 'denied';
        const combined = AbortSignal.any([signal, lifetime.signal, info.a.signal, info.b.signal]);
        const resolve = async () => {
          const entries = await directory.resolve(target.pluginId, target.locationId);
          const item = entries[0];
          if (combined.aborted || entries.length !== 1 || !item || item.link || item.pluginId !== target.pluginId ||
              item.locationId !== target.locationId || (!item.indexed && !item.control && !item.location.anchorId) ||
              item.control?.searchable === false || ['permission_denied','plugin_disabled'].includes(item.location.reason ?? '')) return;
          return item.location.title;
        };
        const title = await resolve();
        if (!title || grants.size >= 128) return 'denied';
        const choice = await ask(target, title, info.persistent, combined);
        if (choice === 'denied' || combined.aborted || (await resolve()) !== title || combined.aborted) return 'denied';
        if (choice === 'always') {
          if (!info.persistent) return 'denied';
          try { storage()?.setItem(info.key, '0'); if (saved(info.key) !== 0) return 'denied'; } catch { return 'denied'; }
        }
        install(target, info.key, choice);
        return choice;
      },
    });
  }
  return { scope,
    acquire(consumer: string, pluginId: string, locationId: string) {
      const target = {consumer, pluginId, locationId};
      const grant = find(target);
      if (!grant) return;
      const key = describe(target)!.key;
      grant.used = Date.now();
      if (grant.duration === 'once') grant.consumed = true;
      // Do not rewrite the persistent grant on use: a concurrent revocation must win.
      publish();
      return { signal: grant.controller.signal, release: () => {
        if (grant.consumed && grants.get(key) === grant) drop(key);
      } };
    },
    unload(id: string) {
      for (const [key,g] of grants) if (g.consumer === id || g.pluginId === id) drop(key);
    },
    dispose() {
      lifetime.abort(); sources.delete(rows);
      if (typeof window !== 'undefined') window.removeEventListener?.('storage', changed);
      for (const key of grants.keys()) drop(key);
    },
  };
}
