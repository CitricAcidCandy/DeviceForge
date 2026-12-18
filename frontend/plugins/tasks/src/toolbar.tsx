import { useEffect, useRef, useState } from 'react';
import type { HostContext, WorkspaceLayoutNode, WorkspaceViewRef } from '@deviceforge/plugin-sdk';
import { sha256 } from '@noble/hashes/sha2.js';
import { Button } from './view-support.tsx';

/** 工具栏只消费公开视图引用，挂载仍走宿主既有的有界挂载管线。 */
function viewReference(value: unknown): value is WorkspaceViewRef {
  return value !== null && typeof value === 'object' &&
    'pluginId' in value && typeof value.pluginId === 'string' &&
    'viewId' in value && typeof value.viewId === 'string';
}
function references(node: WorkspaceLayoutNode | null, id: string): boolean {
  if (!node) return false;
  if (node.kind === 'view') return node.instanceId === id;
  if (node.kind === 'tabs') return node.items.some((item) => references(item.node, id));
  return node.children?.some((item) => references(item, id)) ?? false;
}
export function TaskToolbar({ context, pointId, focusQuery }: { context: HostContext; pointId: string; focusQuery(): void }) {
  const points = context.extensions?.points;
  const toolbar = useRef<HTMLDivElement>(null);
  const [entries, setEntries] = useState<readonly { id: string; title: string; provider: WorkspaceViewRef }[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!points) return;
    const ref = { id: pointId, version: '1.0' };
    const refresh = () => {
      const tools = points.list(ref).flatMap(({ id, state, mode, data }) => {
        if (state !== 'active' || mode !== 'append' || data === null || typeof data !== 'object' || Array.isArray(data) ||
          typeof data.title !== 'string' || !data.title.trim() || !viewReference(data.view)) return [];
        return [{ id, title: data.title, provider: data.view }];
      });
      const active = toolbar.current?.ownerDocument.activeElement;
      const focused = active && toolbar.current?.contains(active) ? active.closest<HTMLElement>('[data-tool]')?.dataset.tool : null;
      if (focused && !tools.some((tool) => tool.id === focused)) focusQuery();
      setEntries(tools);
    };
    refresh();
    const release = points.subscribe(refresh);
    return () => { void release(); };
  }, [points, pointId, focusQuery]);
  const ui = context.ui;
  if (!ui || !entries.length) return null;
  return <div ref={toolbar} className="flex max-h-24 min-w-0 max-w-full flex-wrap items-center gap-2 overflow-y-auto p-1" aria-label="插件任务工具">
    {entries.map((entry) => {
      const provider = entry.provider;
      return <span key={entry.id} data-tool={entry.id} className="min-w-0 max-w-full"><Button variant="outline" className="h-auto min-h-10 max-w-full" onClick={() => {
        try {
          const digest = Array.from(sha256(new TextEncoder().encode(entry.id)), (byte) => byte.toString(16).padStart(2, '0')).join('');
          const instanceId = `${pointId}.tool.${digest}`;
          const workspaceId = `${pointId.slice(0, -'.toolbar'.length)}.workspace`;
          ui.open({
            instanceId, workspaceId, provider,
          }, context.signal);
          const layout = ui.readLayout(workspaceId);
          if (layout && !references(layout.root, instanceId) &&
            ![...layout.floating, ...layout.overlays].some((item) => item.instanceId === instanceId))
            ui.writeLayout(workspaceId, {
              ...layout, floating: [...layout.floating, { instanceId, x: 56, y: 56, width: 520, height: 360, z: layout.floating.length + 1 }],
            });
          setError(null);
        } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
      }}><span className="whitespace-normal break-all">{entry.title}</span></Button></span>;
    })}
    {error && <span role="alert" className="text-[12px] text-[color:var(--destructive)]">{error}</span>}
  </div>;
}
