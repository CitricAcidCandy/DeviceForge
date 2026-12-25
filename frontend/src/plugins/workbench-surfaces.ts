import type { WorkbenchSurfaces } from '../plugin-sdk/index.ts';

type MenuItem = Parameters<WorkbenchSurfaces['registerContextMenu']>[0];
type StatusItem = Parameters<WorkbenchSurfaces['registerStatusBar']>[0];
type Kind = 'menu' | 'status';
type Entry = Readonly<StatusItem & { key: string; kind: Kind; owner: string }>;
export type WorkbenchGroup = { readonly name: string; readonly items: readonly Entry[] };

// 同一工作台的多个插件共享目录；插件只拿到自己注册项的句柄。
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

function groups(kind: Kind): readonly WorkbenchGroup[] {
  const sorted = [...entries.values()].filter(item => item.kind === kind && !item.hidden)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || compare(a.group ?? '', b.group ?? '') ||
      compare(a.owner, b.owner) || compare(a.id, b.id));
  const result = new Map<string, Entry[]>();
  for (const item of sorted) {
    const group = item.group ?? '';
    if (!result.has(group)) result.set(group, []);
    result.get(group)!.push(item);
  }
  return [...result].map(([name, items]) => ({ name, items }));
}

let snapshot = { menu: groups('menu'), status: groups('status') };
export const workbenchStore = {
  snapshot: () => snapshot,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  async invoke(item: Entry) {
    // React 尚未提交更新时，旧节点也不能调用已卸载或已变更的动作。
    if (entries.get(item.key) === item && !item.hidden && !item.disabled) await item.handler?.();
  },
};

function publish(kind?: Kind) {
  snapshot = kind ? { ...snapshot, [kind]: groups(kind) } : { menu: groups('menu'), status: groups('status') };
  for (const listener of [...listeners]) listener();
}

function validate(kind: Kind, item: StatusItem) {
  if (typeof item.id !== 'string' || !item.id.trim() || typeof item.label !== 'string' || !item.label.trim())
    throw new Error('工作台扩展项需要非空 id 和 label');
  if ((item.order !== undefined && !Number.isFinite(item.order)) ||
      (item.group !== undefined && typeof item.group !== 'string') ||
      (item.title !== undefined && typeof item.title !== 'string') ||
      (item.disabled !== undefined && typeof item.disabled !== 'boolean') ||
      (item.hidden !== undefined && typeof item.hidden !== 'boolean') ||
      (item.tone !== undefined && !['default', 'success', 'warning', 'error'].includes(item.tone)) ||
      ((kind === 'menu' || item.handler !== undefined) && typeof item.handler !== 'function'))
    throw new Error('工作台扩展项参数无效');
}

export function createWorkbenchSurfaces(owner: string, signal: AbortSignal): WorkbenchSurfaces {
  const owned = new Set<string>();
  function clear() {
    if (!owned.size) return;
    for (const key of owned) entries.delete(key);
    owned.clear();
    publish();
  }
  function register(kind: Kind, input: MenuItem | StatusItem) {
    const item = { ...input };
    validate(kind, item);
    const key = JSON.stringify([owner, kind, item.id]);
    if (signal.aborted) throw new Error('工作台扩展作用域已撤销');
    if (entries.has(key)) throw new Error(`工作台扩展项已注册：${item.id}`);
    let current: Entry = Object.freeze({ ...item, key, kind, owner });
    if (!owned.size) signal.addEventListener('abort', clear, { once: true });
    owned.add(key);
    entries.set(key, current);
    publish(kind);
    return {
      update(changes: Partial<Omit<StatusItem, 'id'>>) {
        const next = { ...current, ...changes, key, kind, owner };
        if (next.id !== current.id) throw new Error('工作台扩展项不能更改 id');
        validate(kind, next);
        if (signal.aborted || entries.get(key) !== current) throw new Error('工作台扩展项已释放');
        current = Object.freeze(next);
        entries.set(key, current);
        publish(kind);
      },
      dispose() {
        if (entries.get(key) !== current) return;
        entries.delete(key);
        owned.delete(key);
        if (!owned.size) signal.removeEventListener('abort', clear);
        publish(kind);
      },
    };
  }
  return {
    version: 1,
    registerContextMenu: item => register('menu', item),
    registerStatusBar: item => register('status', item),
  };
}
