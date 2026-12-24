import type {
  Dispose, JsonValue, SharedConfigAccess, SharedConfigEditor, SharedConfigSnapshot, WebPlugin,
} from '../plugin-sdk/index.ts';
import type { ApiClient } from '../services/api/types.ts';
import {
  fetchSharedConfigVersion, publishSharedConfig, querySharedConfigCatalog, querySharedConfigHistory,
  requestSharedConfigs, SharedConfigError, watchSharedConfigs,
  type SharedConfigAction, type SharedConfigState,
} from '../services/api/shared-configs.ts';
import type { PluginScope } from './scope.ts';

type Listener = Parameters<SharedConfigAccess['subscribe']>[1];
type AllListener = Parameters<SharedConfigAccess['subscribeAll']>[0];

function notify<T extends unknown[]>(listeners: Set<(...args: T) => void> | undefined, ...args: T) {
  for (const listener of listeners ?? []) {
    try { listener(...structuredClone(args)); } catch { /* 隔离订阅者异常。 */ }
  }
}

// 对象键顺序不影响配置，数组顺序有意义。
function fingerprint(value: unknown) {
  return JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}

/** 同一宿主的插件与管理界面共享目录和通知流。 */
export function createSharedConfigs(client: ApiClient) {
  const lifetime = new AbortController();
  const consumers = new Set<() => void>();
  const observers = new Set<(state: SharedConfigState) => void>();
  const editorObservers = new Set<() => void>();
  const editors = new Map<string, { owner: string; editor: SharedConfigEditor }>();
  const releases = new Set<Dispose>();
  let state: SharedConfigState = { items: [], auto: true, interval_secs: 300, sources: [] };
  let digest = '';
  let stop: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: AbortController | undefined;
  let dirty = false;
  let sequence = 0;
  let applied = 0;

  function schedule() {
    if (lifetime.signal.aborted || timer) return;
    if (pending) { dirty = true; return; }
    timer = setTimeout(() => {
      timer = undefined;
      const request = pending = new AbortController();
      void sync(undefined, request.signal).catch(() => { /* 断线保留快照，重连补读。 */ }).finally(() => {
        if (request !== pending) return;
        pending = undefined;
        if (dirty) { dirty = false; schedule(); }
      });
    }, 30);
  }

  function watch() {
    stop ??= watchSharedConfigs(client, schedule);
  }

  function stopIfIdle() {
    if (consumers.size || observers.size) return;
    stop?.();
    stop = undefined;
    pending?.abort();
    pending = undefined;
    dirty = false;
    clearTimeout(timer);
    timer = undefined;
  }

  async function sync(action?: SharedConfigAction, signal = lifetime.signal) {
    const ticket = ++sequence;
    const next = await requestSharedConfigs(client, signal, action);
    if (signal.aborted || lifetime.signal.aborted) return;
    // 旧请求不得覆盖新目录。并发写若晚到，再读一次宿主的最终状态。
    if (ticket < applied) {
      if (action && !signal.aborted) await sync(undefined, signal);
      return;
    }
    applied = ticket;
    const hash = fingerprint(next);
    if (hash === digest) return;
    digest = hash;
    state = next;
    for (const update of consumers) update();
    notify(observers, state);
  }

  async function prepare(plugin: WebPlugin, scope: PluginScope): Promise<SharedConfigAccess | undefined> {
    const declarations = plugin.config_subscriptions;
    if (!declarations?.length) return;
    // The host also uses this key as a snapshot filename. ':' is not a valid plugin character.
    const name = 'browser.' + plugin.id;
    const signal = AbortSignal.any([scope.context.signal, lifetime.signal]);
    const defaults = new Map(declarations.map(d => [d.id, structuredClone(d.defaults)]));
    const listeners = new Map<string, Set<Listener>>();
    const all = new Set<AllListener>();
    let rows = new Map<string, SharedConfigSnapshot>();
    let closed = false;

    function check(id?: string) {
      if (closed || signal.aborted) throw new SharedConfigError('cancelled', '插件已撤销');
      if (id !== undefined && !defaults.has(id)) throw new SharedConfigError('not_subscribed', '未声明该配置订阅');
    }
    function combined(other?: AbortSignal) {
      check();
      return other ? AbortSignal.any([signal, other]) : signal;
    }
    function effective(id: string) {
      const row = rows.get(id);
      return row?.enabled ? row.effective : defaults.get(id);
    }
    function update() {
      if (closed || signal.aborted) return;
      const previous = rows;
      rows = new Map(state.items.filter(row => row.plugin === name && defaults.has(row.id)).map(row => [row.id, row]));
      let changed = false;
      for (const id of defaults.keys()) {
        if (fingerprint(previous.get(id)) === fingerprint(rows.get(id))) continue;
        changed = true;
        notify(listeners.get(id), effective(id), rows.get(id));
      }
      if (changed) notify(all, [...rows.values()]);
    }
    async function override(action: 'override' | 'workspace' | 'runtime', id: string, value: JsonValue, other?: AbortSignal) {
      check(id);
      await sync({ action, plugin: name, id, value }, combined(other));
      check();
      return structuredClone(rows.get(id));
    }

    check();
    async function release() {
      if (closed) return;
      closed = true;
      releases.delete(release);
      consumers.delete(update);
      listeners.clear();
      all.clear();
      rows.clear();
      let removed = false;
      for (const [id, entry] of editors) {
        if (entry.owner === name) { editors.delete(id); removed = true; }
      }
      if (removed) notify(editorObservers);
      stopIfIdle();
      await sync({ action: 'unregister', plugin: name }, AbortSignal.timeout(3000)).catch(() => {});
    }
    releases.add(release);
    scope.context.onDispose(release);
    try {
      await sync({ action: 'register', plugin: name, config_subscriptions: declarations }, signal);
    } catch (error) {
      await release();
      throw error;
    }
    check();
    update();
    consumers.add(update);
    watch();
    return {
      get(id) { check(); return structuredClone(effective(id)); },
      getSnapshot(id) { check(); return structuredClone(rows.get(id)); },
      list() { check(); return structuredClone([...rows.values()]); },
      status() {
        check();
        let error_count = 0;
        let last_checked_at = 0;
        for (const row of rows.values()) {
          if (row.error) error_count++;
          last_checked_at = Math.max(last_checked_at, row.checked_at);
        }
        return { auto: state.auto, interval_secs: state.interval_secs, sources: [...state.sources],
          total: rows.size, error_count, last_checked_at };
      },
      diagnostics() {
        check();
        return [...rows.values()].map(({ plugin, id, version, remote_version, checked_at,
          enabled, locked, auto_update, required, error }) => ({
          plugin, id, version, remote_version, checked_at, enabled, locked, auto_update, required, error,
        }));
      },
      subscribe(id, listener) {
        check(id);
        const group = listeners.get(id) ?? new Set<Listener>();
        listeners.set(id, group);
        group.add(listener);
        return () => { group.delete(listener); };
      },
      subscribeAll(listener) {
        check();
        all.add(listener);
        return () => { all.delete(listener); };
      },
      async refresh(id, options) {
        check(id);
        await sync({ action: 'refresh', plugin: name, ...(id !== undefined && { id }),
          ...(options?.force !== undefined && { force: options.force }) }, combined(options?.signal));
        check();
        return structuredClone(id === undefined ? [...rows.values()] : rows.get(id));
      },
      setPersonalOverride: (id, value, other) => override('override', id, value, other),
      clearPersonalOverride: (id, other) => override('override', id, null, other),
      setWorkspaceOverride: (id, value, other) => override('workspace', id, value, other),
      setRuntimeOverride: (id, value, other) => override('runtime', id, value, other),
      async catalog(options) {
        check(options?.id);
        const result = await querySharedConfigCatalog(client, combined(options?.signal), options);
        const entries = result.entries.filter(entry => defaults.has(entry.id));
        return { entries, total: entries.length };
      },
      async history(id, options) {
        check(id);
        return querySharedConfigHistory(client, combined(options?.signal), id, options?.source);
      },
      async fetchVersion(id, version, options) {
        check(id);
        return fetchSharedConfigVersion(client, combined(options?.signal), id, version, options?.source);
      },
      async publish(input, other) {
        check(input.id);
        return publishSharedConfig(client, combined(other), input);
      },
      registerEditor(id, editor) {
        check(id);
        if (editors.has(id)) throw new Error('该配置已注册编辑器');
        const entry = { owner: name, editor };
        editors.set(id, entry);
        notify(editorObservers);
        return () => {
          if (editors.get(id) !== entry) return;
          editors.delete(id);
          notify(editorObservers);
        };
      },
    };
  }

  return {
    prepare,
    snapshot: () => structuredClone(state),
    subscribeState(listener: (state: SharedConfigState) => void) {
      lifetime.signal.throwIfAborted();
      observers.add(listener);
      watch();
      schedule();
      return () => { observers.delete(listener); stopIfIdle(); };
    },
    getEditor: (id: string) => editors.get(id)?.editor,
    editor(plugin: string, id: string) {
      const entry = editors.get(id);
      return entry?.owner === plugin ? entry.editor : undefined;
    },
    listEditorIds: () => [...editors.keys()],
    subscribeEditors(listener: () => void) {
      lifetime.signal.throwIfAborted();
      editorObservers.add(listener);
      return () => { editorObservers.delete(listener); };
    },
    async dispose() {
      lifetime.abort();
      observers.clear();
      editorObservers.clear();
      consumers.clear();
      stopIfIdle();
      await Promise.all([...releases].map(release => release()));
    },
  };
}
