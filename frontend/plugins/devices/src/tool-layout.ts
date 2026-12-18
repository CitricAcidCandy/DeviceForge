import type { WorkspaceLayout, WorkspaceLayoutNode } from '@deviceforge/plugin-sdk';

function without(node: WorkspaceLayoutNode | null, removed: ReadonlySet<string>): WorkspaceLayoutNode | null {
  if (!node || !removed.size) return node;
  if (node.kind === 'view') return removed.has(node.instanceId) ? null : node;
  if (node.kind === 'tabs') {
    const items = node.items.flatMap((item) => {
      const child = without(item.node, removed);
      return child ? [{ ...item, node: child }] : [];
    });
    if (items.length === node.items.length && items.every((item, index) => item.node === node.items[index]?.node)) return node;
    if (items.length === 1) return items[0]?.node ?? null;
    const active = items.find((item) => item.id === node.active) ?? items[0];
    return active ? { ...node, items, active: active.id } : null;
  }
  if (node.kind === 'custom') {
    if (!node.children) return node;
    const children = node.children.flatMap((child) => {
      const next = without(child, removed);
      return next ? [next] : [];
    });
    return children.length === node.children.length && children.every((child, index) => child === node.children?.[index])
      ? node : { ...node, children };
  }
  const retained = node.children.flatMap((child, index) => {
    const next = without(child, removed);
    return next ? [{ node: next, weight: node.weights[index] ?? 1 }] : [];
  });
  if (retained.length === node.children.length && retained.every((item, index) => item.node === node.children[index])) return node;
  if (retained.length < 2) return retained[0]?.node ?? null;
  const total = retained.reduce((sum, item) => sum + item.weight, 0);
  return { ...node, children: retained.map((item) => item.node), weights: retained.map((item) => item.weight / total) };
}

/** 只移动本消费者拥有的工具实例，不覆盖其他插件已经提供的内容与草稿。 */
export function deviceToolLayout(layout: WorkspaceLayout, previous: ReadonlySet<string>, ordered: readonly { instanceId: string; title: string }[]): WorkspaceLayout {
  let root = without(layout.root, previous);
  const oldTools = layout.root?.kind === 'split' ? layout.root.children[1] : layout.root;
  const current = oldTools?.kind === 'tabs' ? oldTools.active : oldTools?.kind === 'view' ? oldTools.instanceId : null;
  const items = ordered.map(({ instanceId, title }) => ({ id: instanceId, title, node: { kind: 'view' as const, instanceId } }));
  const first = items[0];
  if (first) {
    const tools: WorkspaceLayoutNode = {
      kind: 'tabs', items, active: items.find((item) => item.id === current)?.id ?? first.id,
    };
    const retainedSplit = layout.root?.kind === 'split' && layout.root.children.length === 2 &&
      root === layout.root.children[0] && oldTools && !without(oldTools, previous);
    root = !root ? tools : retainedSplit && layout.root?.kind === 'split' ? { ...layout.root, children: [root, tools] }
      : { kind: 'split', direction: 'horizontal', weights: [0.7, 0.3], children: [root, tools] };
  }
  return {
    ...layout, root,
    floating: layout.floating.filter((view) => !previous.has(view.instanceId)),
    overlays: layout.overlays.filter((view) => !previous.has(view.instanceId)),
  };
}
