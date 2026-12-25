import type { StaticControl } from '../plugin-sdk/index.ts';

// Only the host's verified installed-package adapter can supply a revision and scanner.
// No plugin-provided DOM strings, paths, roles or privileges are serialized.
export interface FunctionCatalogSource {
  readonly revision?: string | undefined;
  readonly staticControls?: readonly StaticControl[];
  readonly discoverControls?: ((signal: AbortSignal) => Promise<readonly StaticControl[]>) | undefined;
}
export type CatalogHint = { title: string; type: string; keywords?: readonly string[]; container?: string; semanticId?: string };
export const maxCatalogHints = 1000;
const schema = 4;
const maxCacheLength = 512_000;
const keyFor = (id: string) => 'deviceforge:controls:2:' + id;
const validType = /^(button|input|textarea|select|a|link|summary|tab|checkbox|radio|switch|textbox|searchbox|combobox|listbox|range|slider|spinbutton|menuitem|menuitemcheckbox|menuitemradio|treeitem|control|region|group|radiogroup|toolbar|navigation|form|dialog|alertdialog|menu|menubar|tablist|tabpanel|main|complementary|heading|details|aside)$/;
function safeName(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 48 && /\p{L}/u.test(value) &&
    !/[\p{Cc}\p{Cf}@\\/=<>`{}$]|[:：]\s*\S|\d{4}|[a-z0-9_-]{24}|password|secret|token|bearer|api[-_ ]?key|密钥|密码|令牌|口令|私钥|凭据|select\s+.+\s+from|insert into|update .+ set/iu.test(value);
}
export function cleanHint(item: CatalogHint): CatalogHint[] {
  if (!safeName(item?.title) || typeof item.type !== 'string' || !validType.test(item.type)) return [];
  const keywords = Array.isArray(item.keywords) ?
    [...new Set(item.keywords.slice(0, 8).filter(safeName))].filter(name => name !== item.title) : [];
  if (/\s/.test(item.title) && /\p{Script=Han}/u.test(item.title) && /[a-z]/i.test(item.title)) {
    const compact = item.title.replace(/\s+/g, '');
    if (safeName(compact) && !keywords.includes(compact)) keywords.unshift(compact);
  }
  return [{ title: item.title, type: item.type,
    ...(keywords.length ? { keywords } : {}),
    ...(typeof item.semanticId === 'string' && /^[a-z][\w.-]{0,79}$/i.test(item.semanticId)
      ? { semanticId: item.semanticId } : {}),
    ...(typeof item.container === 'string' && /^(view|page|panel|component|workspace):[\w.-]{1,180}$/.test(item.container)
      ? { container: item.container } : {}) }];
}
// One active immutable revision per plugin. Replacing this slot also retires its
// write lease, so a scan still running in another tab cannot resurrect old hints.
type Slot = { revision: string; lease: string; text?: string };
type Hit = { items: CatalogHint[]; savedAt: number; source: 'session' | 'indexedDB' };
const storeName = 'catalogs';
const current = new Map<string, { revision: string }>();
const pending = new Map<string, Promise<unknown>>();

function database(): IDBFactory | undefined {
  try { return globalThis.indexedDB; } catch { return; }
}

// Serialize open/forget/write even if IDB connections finish opening out of order.
// A blocked upgrade, sandbox or exhausted quota is a cache miss, not a load failure.
function transact<T>(id: string, factory: IDBFactory,
  update: (slot: Slot | undefined, store: IDBObjectStore) => T): Promise<T | undefined> {
  const run = () => new Promise<T | undefined>(resolve => {
    let db: IDBDatabase | undefined, tx: IDBTransaction | undefined, value: T | undefined;
    let done = false;
    const finish = (result?: T) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      db?.close();
      resolve(result);
    };
    const fail = () => {
      try { tx?.abort(); } catch { /* already closed */ }
      finish();
    };
    const timer = setTimeout(fail, 1000);
    try {
      const request = factory.open('deviceforge-function-index', 1);
      request.onblocked = request.onerror = fail;
      request.onupgradeneeded = () => {
        if (done) { request.transaction?.abort(); return; }
        request.result.createObjectStore(storeName);
      };
      request.onsuccess = () => {
        db = request.result;
        if (done) { db.close(); return; }
        try {
          tx = db.transaction(storeName, 'readwrite');
          tx.oncomplete = () => finish(value);
          tx.onabort = tx.onerror = fail;
          const store = tx.objectStore(storeName);
          const read = store.get(id);
          read.onsuccess = () => {
            try { value = update(read.result, store); } catch { fail(); }
          };
        } catch { fail(); }
      };
    } catch { fail(); }
  });
  const result = (pending.get(id) ?? Promise.resolve()).then(run);
  pending.set(id, result);
  void result.then(() => { if (pending.get(id) === result) pending.delete(id); });
  return result;
}

export async function forgetCatalog(id: string): Promise<void> {
  current.delete(id);
  try { sessionStorage.removeItem(keyFor(id)); } catch { /* storage disabled */ }
  const factory = database();
  if (factory) await transact(id, factory, (_, store) => store.delete(id));
}

export function openCatalog(id: string, revision: string | undefined, active: () => boolean) {
  if (!revision || !/^[a-f0-9]{64}$/.test(revision)) return;
  const key = keyFor(id);
  const existing = current.get(id);
  const token = existing?.revision === revision ? existing : { revision };
  current.set(id, token);
  const valid = () => active() && token === current.get(id);
  const parse = (text: unknown, source: Hit['source']): Hit | undefined => {
    if (typeof text !== 'string' || text.length > maxCacheLength) return;
    try {
      const data = JSON.parse(text);
      if (data?.schema !== schema || data.revision !== revision || !Array.isArray(data.items) ||
          !Number.isSafeInteger(data.savedAt) || data.savedAt <= 0) return;
      const items = data.items.slice(0, maxCatalogHints).flatMap(cleanHint);
      if (items.length) return { items, savedAt: data.savedAt, source };
    } catch { /* corrupt record */ }
    return;
  };
  let session: Storage | undefined, fallback: Hit | undefined;
  try {
    session = sessionStorage;
    fallback = parse(session.getItem(key), 'session');
    if (!fallback) session.removeItem(key);
  } catch { session = undefined; }
  const factory = database();
  let lease: string | undefined;
  const mirror = (text: string) => {
    try { session?.setItem(key, text); return !!session; } catch { return false; }
  };
  // A session copy may outlive a different tab's uninstall. Prefer the durable
  // slot when reachable; with no IndexedDB the fast path remains synchronous.
  const read = factory && transact(id, factory, (slot, store) => {
    if (!valid()) return;
    if (slot?.revision === revision && typeof slot.lease === 'string') return slot;
    const next: Slot = { revision, lease: Date.now() + '-' + Math.random() };
    store.put(next, id);
    return next;
  }).then(slot => {
    if (!valid()) return;
    if (!slot) return fallback;
    lease = slot.lease;
    const hit = parse(slot.text, 'indexedDB');
    if (hit) mirror(JSON.stringify({ schema, revision, savedAt: hit.savedAt, items: hit.items }));
    else try { session?.removeItem(key); } catch { /* disabled */ }
    return hit;
  });
  return {
    valid, read, fallback,
    async save(entries: CatalogHint[], savedAt: number) {
      if (!valid()) return false;
      const items = entries.slice(0, maxCatalogHints).flatMap(cleanHint);
      const text = JSON.stringify({ schema, revision, savedAt, items });
      if (!items.length || text.length > maxCacheLength) return false;
      if (!factory || !lease) return mirror(text);
      const persisted = await transact(id, factory, (slot, store) => {
        if (!valid() || !slot || slot.revision !== revision || slot.lease !== lease) return false;
        store.put({ revision, lease, text }, id);
        return true;
      });
      if (!valid() || persisted === false) return false;
      return mirror(text) || !!persisted;
    },
  };
}
