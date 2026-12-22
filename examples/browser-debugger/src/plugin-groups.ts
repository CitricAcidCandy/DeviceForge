import { array, object, targetKey, text } from './protocol.ts';
import type { Target } from './protocol.ts';

export function pluginKey(target: Target) {
  return target.installationId ? 'installation:' + target.installationId : 'component:' + target.kind + ':' + target.pluginId;
}
export const pluginName = (target: Target) => target.name || '未命名插件';

// 用宿主登记的安装关系配对，不从相似名称、ID 后缀或版本猜测归属。
export function describeTargets(targets: readonly Target[], installations: readonly unknown[], bundled: readonly unknown[]) {
  const owners = new Map<string, { id: string; name: string; version: string } | null>();
  for (const raw of installations) {
    const entry = object(raw), id = text(entry.id);
    if (!id) continue;
    for (const value of array(entry.components)) {
      const part = object(value), key = text(part.kind) + ':' + text(part.id);
      if (owners.has(key) && owners.get(key)?.id !== id) owners.set(key, null);
      else owners.set(key, { id, name: text(entry.name), version: text(entry.version) });
    }
  }
  const titles = new Map(bundled.map(raw => [text(object(raw).id), text(object(raw).title)]));
  // 旧目录有时只给出组件标题。先选出同包统一的展示名，避免两端记录出现不同名称。
  const names = new Map<string, string>();
  for (const target of targets) {
    const key = target.kind + ':' + target.pluginId;
    const owner = owners.get(key);
    const title = [owner?.name, target.kind === 'browser' ? titles.get(target.pluginId) : '', target.name]
      .find(name => name?.trim() && name !== target.pluginId && name !== owner?.id);
    const group = owner ? 'installation:' + owner.id : key;
    if (title && !names.has(group)) names.set(group, title);
  }
  let unnamed = 0;
  return targets.map(target => {
    const key = target.kind + ':' + target.pluginId;
    const owner = owners.get(key);
    const group = owner ? 'installation:' + owner.id : key;
    if (!names.has(group)) names.set(group, '未命名插件 ' + ++unnamed);
    return { ...target, name: names.get(group)!, ...(owner && { installationId: owner.id, installationVersion: owner.version }) };
  });
}

export function pluginGroups(targets: readonly Target[], currentWindow: string | null) {
  const groups = new Map<string, Target[]>();
  for (const target of targets) {
    const key = pluginKey(target);
    const group = groups.get(key) ?? [];
    group.push(target);
    groups.set(key, group);
  }
  return [...groups].map(([key, components]) => {
    const first = components[0]!;
    const windows = [...new Set(components.flatMap(item => item.instanceId ? [item.instanceId] : []))];
    const preferred = currentWindow && windows.includes(currentWindow) ? currentWindow : windows.length === 1 ? windows[0] : null;
    function members(instance: string | null | undefined) {
      return components.filter(item => !item.instanceId || item.instanceId === instance)
        .sort((a, b) => Number(a.kind === 'server') - Number(b.kind === 'server'));
    }
    return { key, name: pluginName(first), version: first.installationVersion || first.version, components, windows, preferred, members };
  });
}

export function selectionKey(targets: readonly Target[]) {
  return JSON.stringify(targets.map(targetKey).sort());
}
