import type { JsonValue, PluginStorage } from '../plugin-sdk/index.ts';

type Area = ReturnType<PluginStorage['scope']>;
type Snapshot = Awaited<ReturnType<Area['exportData']>>;
type Change<T> = { result: T; next?: Snapshot };
type Commit<T> = { result: T; update?: { text: string; total: number } };
const database = 'deviceforge.plugin-storage';
const storeName = 'kv';
const encoder = new TextEncoder();
const sessions = new Map<string, string>();
const reserved = new Set(['__proto__', 'prototype', 'constructor']);

function checkIdentifier(name: string) {
  if (typeof name !== 'string' || !name.trim() || name.length > 256 || /[\x00-\x1f\x7f]/u.test(name)) {
    throw new TypeError('无效的插件存储标识');
  }
}

function checkKey(key: string) {
  checkIdentifier(key);
  if (reserved.has(key)) throw new TypeError('插件存储键使用了保留名称');
}

function checkQuota(size: number, limit: number) {
  if (size > limit) throw new DOMException('插件存储配额不足', 'QuotaExceededError');
}

// 只复制自有数据属性，不执行 getter/toJSON；限制展开量，避免共享引用指数膨胀。
function copyJson(input: unknown, limit: number, initialDepth = 0): JsonValue {
  const ancestors = new Set<object>();
  let size = 0;
  function visit(value: unknown, depth: number): JsonValue {
    size += typeof value === 'string' ? value.length + 2 : 1;
    checkQuota(size, limit);
    if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value !== 'object' || depth > 64 || ancestors.has(value)) throw new TypeError('无效的 JSON 数据');
    const array = Array.isArray(value);
    const proto: unknown = Object.getPrototypeOf(value);
    if (!array && proto !== null && proto !== Object.prototype) throw new TypeError('只接受普通 JSON 对象');
    ancestors.add(value);
    const result: Record<string, JsonValue> = {};
    const items: JsonValue[] = [];
    for (const key of Reflect.ownKeys(value)) {
      if (array && key === 'length') continue;
      const field = Object.getOwnPropertyDescriptor(value, key);
      if (typeof key !== 'string' || reserved.has(key) || !field?.enumerable || !('value' in field)) {
        throw new TypeError('不支持的 JSON 属性');
      }
      if (array) {
        if (key !== String(items.length)) throw new TypeError('无效的 JSON 数组');
        items.push(visit(field.value, depth + 1));
      } else {
        size += key.length + 3;
        result[key] = visit(field.value, depth + 1);
      }
    }
    ancestors.delete(value);
    if (array && items.length !== value.length) throw new TypeError('无效的 JSON 数组');
    return array ? items : result;
  }
  return visit(input, initialDepth);
}

function object(value: JsonValue | undefined): value is Record<string, JsonValue> {
  return value !== undefined && value !== null && typeof value === 'object' && !Array.isArray(value);
}

function snapshot(input: unknown, target: Snapshot, limit: number): Snapshot {
  const data = copyJson(input, limit);
  if (!object(data) || Object.keys(data).length !== 6 || data.format !== 1 || data.pluginId !== target.pluginId ||
      data.scope !== target.scope || data.scopeId !== target.scopeId || !object(data.entries) ||
      typeof data.schemaVersion !== 'number' || !Number.isSafeInteger(data.schemaVersion) || data.schemaVersion < 0) {
    throw new TypeError('插件存储快照格式或归属不匹配');
  }
  Object.keys(data.entries).forEach(checkKey);
  return { ...target, schemaVersion: data.schemaVersion, entries: data.entries };
}

// 广播只表示本作用域已失效。监听者重新读取，不传输键值，也不采信广播作为数据源。
type Topic = { listeners: Set<() => void>; channel?: BroadcastChannel };
const topics = new Map<string, Topic>();

function notify(topic: Topic) {
  for (const listener of [...topic.listeners]) {
    if (!topic.listeners.has(listener)) continue;
    try { listener(); } catch { /* 订阅异常不改变提交结果。 */ }
  }
}

function publish(name: string, session: boolean) {
  const topic = topics.get(name);
  if (!session) {
    try {
      const channel = topic?.channel ?? new BroadcastChannel(name);
      try { channel.postMessage('changed'); } finally { if (!topic?.channel) channel.close(); }
    } catch { /* 广播不可用时保留本页通知，数据已经提交。 */ }
  }
  if (topic) notify(topic);
}

function subscribe(name: string, session: boolean, signal: AbortSignal, listener: () => void) {
  signal.throwIfAborted();
  if (typeof listener !== 'function') throw new TypeError('需要插件存储监听函数');
  const topic: Topic = topics.get(name) ?? { listeners: new Set() };
  if (!session && !topic.channel && typeof BroadcastChannel !== 'undefined') {
    topic.channel = new BroadcastChannel(name);
    topic.channel.onmessage = event => { if (event.data === 'changed') notify(topic); };
  }
  topics.set(name, topic);
  const callback = () => { if (!signal.aborted) listener(); };
  topic.listeners.add(callback);
  const release = () => {
    signal.removeEventListener('abort', release);
    if (topic.listeners.delete(callback) && !topic.listeners.size) {
      topic.channel?.close();
      topics.delete(name);
    }
  };
  signal.addEventListener('abort', release, { once: true });
  return release;
}

// [插件] 保存总用量，[插件, 作用域, 标识] 保存快照。同一读写事务防止跨窗口丢写或超额。
function persistent<T>(signal: AbortSignal, key: string[], writable: boolean,
  run: (raw: unknown, used: unknown) => Commit<T>): Promise<Commit<T>> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    if (!globalThis.indexedDB) throw new DOMException('浏览器不支持 IndexedDB', 'NotSupportedError');
    const request = indexedDB.open(database, 1);
    let cancelled = false;
    const stop = () => {
      cancelled = true;
      signal.removeEventListener('abort', stop);
      reject(signal.reason ?? new DOMException('插件存储打开受阻', 'InvalidStateError'));
    };
    signal.addEventListener('abort', stop, { once: true });
    request.onblocked = stop;
    request.onupgradeneeded = () => {
      if (cancelled) request.transaction?.abort();
      else request.result.createObjectStore(storeName);
    };
    request.onerror = () => { signal.removeEventListener('abort', stop); reject(request.error); };
    request.onsuccess = () => {
      signal.removeEventListener('abort', stop);
      const db = request.result;
      try {
        if (cancelled) return;
        signal.throwIfAborted();
        const tx = db.transaction(storeName, writable ? 'readwrite' : 'readonly');
        const store = tx.objectStore(storeName);
        const usageKey = key.slice(0, 1);
        const usage = store.get(usageKey);
        const row = store.get(key);
        let change: Commit<T>;
        const cancel = () => { try { tx.abort(); } catch { /* 已进入提交阶段。 */ } };
        signal.addEventListener('abort', cancel, { once: true });
        tx.onabort = () => {
          signal.removeEventListener('abort', cancel);
          reject(signal.reason ?? tx.error ?? new DOMException('插件存储事务取消', 'AbortError'));
        };
        tx.oncomplete = () => { signal.removeEventListener('abort', cancel); resolve(change); };
        row.onsuccess = () => {
          try {
            signal.throwIfAborted();
            change = run(row.result, usage.result);
            if (change.update) {
              signal.throwIfAborted();
              const { text, total } = change.update;
              if (text) store.put(text, key); else store.delete(key);
              if (total) store.put(total, usageKey); else store.delete(usageKey);
            }
          } catch (error) { cancel(); reject(error); }
        };
      } catch (error) { reject(error); }
      finally { db.close(); } // 已排队的事务继续，空闲时不持有连接。
    };
  });
}

export function createPluginStorage(id: string, signal: AbortSignal): PluginStorage {
  // 与 manager 的插件标识规则一致。命名空间是 IndexedDB 复合键或 Map 键，不是对象属性。
  if (typeof id !== 'string' || !/^[a-z][a-z0-9._-]{0,99}$/.test(id)) throw new TypeError('无效的插件标识');
  function scope(kind: Snapshot['scope'], scopeId?: string): Area {
    signal.throwIfAborted();
    if (kind === 'workspace' || kind === 'device') checkIdentifier(scopeId ?? '');
    else if ((kind !== 'global' && kind !== 'session') || scopeId !== undefined) throw new TypeError('无效的插件存储作用域');
    const session = kind === 'session';
    const key = [id, kind, scopeId ?? ''];
    const name = database + JSON.stringify(key);
    const quotaBytes = (session ? 1 : 5) * 1024 * 1024;
    const empty = (): Snapshot => ({ format: 1, pluginId: id, scope: kind, scopeId: scopeId ?? null, schemaVersion: 0, entries: {} });

    async function access<T>(writable: boolean, action: (data: Snapshot, usedBytes: number) => Change<T>): Promise<T> {
      signal.throwIfAborted();
      function run(raw: unknown, used: unknown): Commit<T> {
        if (raw !== undefined && typeof raw !== 'string') throw new TypeError('插件存储记录损坏');
        const bytes = raw === undefined ? 0 : encoder.encode(raw).length;
        const total = session ? bytes : used === undefined ? 0 : used;
        if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < bytes) throw new TypeError('插件存储用量损坏');
        const data = raw === undefined ? empty() : snapshot(JSON.parse(raw), empty(), quotaBytes);
        const { result, next } = action(data, total);
        if (!next) return { result };
        const text = next.schemaVersion || Object.keys(next.entries).length ? JSON.stringify(next) : '';
        const newTotal = total - bytes + encoder.encode(text).length;
        checkQuota(newTotal, quotaBytes);
        return { result, update: { text, total: newTotal } };
      }
      let change: Commit<T>;
      if (session) {
        // 同一轮内同步读改写；迁移回调发起的下一次操作排到后续微任务。
        await Promise.resolve();
        signal.throwIfAborted();
        change = run(sessions.get(id), undefined);
        signal.throwIfAborted();
        if (change.update) {
          if (change.update.text) sessions.set(id, change.update.text); else sessions.delete(id);
        }
      } else change = await persistent(signal, key, writable, run);
      if (change.update) publish(name, session);
      else signal.throwIfAborted();
      return change.result;
    }

    return Object.freeze<Area>({
      async get(key) {
        checkKey(key);
        return access(false, ({ entries }) => ({ result: Object.hasOwn(entries, key) ? entries[key] : undefined }));
      },
      async set(key, value) {
        signal.throwIfAborted();
        checkKey(key);
        const copy = copyJson(value, quotaBytes, 2);
        return access(true, data => {
          data.entries[key] = copy;
          return { result: undefined, next: data };
        });
      },
      async delete(key) {
        checkKey(key);
        return access(true, data => {
          if (!Object.hasOwn(data.entries, key)) return { result: false };
          delete data.entries[key];
          return { result: true, next: data };
        });
      },
      keys: () => access(false, ({ entries }) => ({ result: Object.keys(entries).sort() })),
      clear: () => access(true, data => data.schemaVersion || Object.keys(data.entries).length
        ? { result: undefined, next: empty() } : { result: undefined }),
      usage: () => access(false, (_, usedBytes) => ({ result: { usedBytes, quotaBytes } })),
      subscribe: listener => subscribe(name, session, signal, listener),
      exportData: () => access(false, data => ({ result: data })),
      async importData(input) {
        signal.throwIfAborted();
        const incoming = snapshot(input, empty(), quotaBytes);
        return access(true, data => {
          if (incoming.schemaVersion < data.schemaVersion) throw new RangeError('不能降级插件存储版本');
          return { next: incoming, result: undefined };
        });
      },
      async migrate(targetVersion, transform) {
        if (!Number.isSafeInteger(targetVersion) || targetVersion < 1 || typeof transform !== 'function') {
          throw new TypeError('无效的插件存储迁移参数');
        }
        return access(true, data => {
          if (targetVersion <= data.schemaVersion) return { result: false };
          const entries = transform(data.entries, data.schemaVersion);
          const next = snapshot({ ...data, schemaVersion: targetVersion, entries }, empty(), quotaBytes);
          return { next, result: true };
        });
      },
    });
  }
  return Object.freeze<PluginStorage>({ ...scope('global'), version: 1, scope });
}
