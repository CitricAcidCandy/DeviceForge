import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { HostContext, SurfaceRef } from '@deviceforge/plugin-sdk';

/** 页面切换释放旧面板。页面主布局和用户保存的视图不随扩展贡献变动。 */
export function WorkspacePanels({ context, pageId, workspaceId, surface }: {
  surface: SurfaceRef;
  context: HostContext; pageId: string; workspaceId: string;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const surfaces = context.extensions?.surfaces;
  const supported = !!surfaces?.define && surfaces.features.includes('surface.layouts@1');
  const subscribe = useCallback((listener: () => void) => {
    if (!supported || !surfaces || context.signal.aborted) return () => {};
    const release = surfaces.subscribe(listener);
    return () => { void release(); };
  }, [supported, surfaces, context.signal]);
  const enabled = useSyncExternalStore(subscribe, () => supported && !!surfaces && !context.signal.aborted &&
    surfaces.list(surface, { pageId, workspaceId })
      .some(item => item.state === 'active'));
  useEffect(() => {
    if (!enabled || !surfaces || !anchor.current || context.signal.aborted) return;
    const handle = surfaces.present(surface, {
      anchor: anchor.current, context: { pageId, workspaceId }, layout: 'tabs', signal: context.signal,
    });
    return () => { queueMicrotask(() => { void handle.dispose(); }); };
  }, [enabled, surface, surfaces, pageId, workspaceId, context.signal]);
  return enabled ? <div ref={anchor} className="max-h-[36%] min-w-0 shrink-0 overflow-auto border-hairline has-[[data-surface-layout]]:border-t has-[[data-surface-layout]]:p-2" /> : null;
}
