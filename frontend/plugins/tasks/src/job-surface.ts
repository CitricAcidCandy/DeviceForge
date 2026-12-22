import { createContext, createElement, useCallback, useContext, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { HistoricalJob, HostContext, SurfacePresentationHandle, WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import { taskSurfaces } from './surfaces.ts';

export const TaskSurfaceOwner = createContext<{ pluginId: string; instance?: WorkspaceViewContext }>({
  pluginId: 'deviceforge_tasks',
});

export function JobSurface({ host, job, kind }: {
  host: HostContext; job: HistoricalJob; kind: keyof ReturnType<typeof taskSurfaces>;
}) {
  const { pluginId, instance } = useContext(TaskSurfaceOwner);
  const surfaces = host.extensions?.surfaces;
  const { signal } = host;
  const ref = useMemo(() => taskSurfaces(pluginId)[kind], [pluginId, kind]);
  const { id: jobId, operation, status } = job;
  const anchor = useRef<HTMLDivElement>(null);
  const presentation = useRef<SurfacePresentationHandle | null>(null);
  const subscribe = useCallback((notify: () => void) => {
    if (!surfaces?.define || signal.aborted || instance?.signal.aborted) return () => {};
    const release = surfaces.subscribe(notify);
    const releaseVisibility = instance?.subscribeVisibility(notify);
    return () => { void release(); void releaseVisibility?.(); };
  }, [surfaces, signal, instance]);
  const active = useSyncExternalStore(subscribe, () => !signal.aborted && !!surfaces?.define &&
    (!instance || (!instance.signal.aborted && instance.snapshot().visible)) &&
    surfaces.list(ref, { jobId, operation, status }).some((entry) => entry.state === 'active'), () => false);

  // 切换任务或隐藏时关闭旧呈现。同一任务的状态变化保留已选标签。
  useLayoutEffect(() => () => {
    const previous = presentation.current;
    presentation.current = null;
    // 宿主可能在锚点内维护独立 React 根，等当前提交完成再卸载。
    if (previous) void Promise.resolve().then(previous.dispose).catch(() => undefined);
  }, [active, surfaces, ref, signal, instance, jobId]);
  useLayoutEffect(() => {
    if (!active || !anchor.current || !surfaces || signal.aborted || instance?.signal.aborted) return;
    const context = { jobId, operation, status };
    if (presentation.current) {
      presentation.current.updateContext(context);
      return;
    }
    const layout: 'menu' | 'tabs' = kind === 'actions' ? 'menu' : 'tabs';
    const layouts = surfaces.features.some((feature) => String(feature) === 'surface.layouts@1');
    presentation.current = surfaces.present(ref, {
      anchor: anchor.current, context, signal, ...(layouts ? { layout } : {}),
    });
  }, [active, surfaces, ref, kind, signal, instance, jobId, operation, status]);

  return active ? createElement('div', { key: jobId, ref: anchor, className: 'min-w-0 max-w-full empty:hidden' }) : null;
}
