import { useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { HostContext, JsonValue, SurfacePresentationHandle, SurfaceRef } from '@deviceforge/plugin-sdk';

export const deviceReferenceSchema: JsonValue = {
  type: 'object', additionalProperties: false, required: ['providerId', 'generation', 'localId'],
  properties: {
    providerId: { type: 'string', minLength: 1 }, generation: { type: 'string', minLength: 1 },
    localId: { type: 'string', minLength: 1 },
  },
};

/** 仅当前条目的操作区订阅目录。贡献出现、撤回或条件变化时同步增减锚点。 */
export function useEntryActions(host: HostContext, surface: SurfaceRef, context: JsonValue,
  layout: 'menu' | 'toolbar', lifetime = host.signal) {
  const surfaces = host.extensions?.surfaces;
  const signal = useMemo(() => lifetime === host.signal ? lifetime : AbortSignal.any([host.signal, lifetime]),
    [host.signal, lifetime]);
  const anchor = useRef<HTMLDivElement>(null);
  const mounted = useRef<{ handle: SurfacePresentationHandle; context: JsonValue } | null>(null);
  const subscribe = useCallback((notify: () => void) => {
    if (!surfaces?.define || signal.aborted) return () => {};
    const release = surfaces.subscribe(notify);
    const abort = () => { void release(); notify(); };
    signal.addEventListener('abort', abort, { once: true });
    return () => {
      signal.removeEventListener('abort', abort);
      if (!signal.aborted) void release();
    };
  }, [surfaces, signal]);
  const active = useSyncExternalStore(subscribe, () => {
    if (!surfaces?.define || signal.aborted) return false;
    return surfaces.list(surface, context).some(item => item.state === 'active');
  }, () => false);

  useLayoutEffect(() => {
    if (!active || !surfaces || !anchor.current || signal.aborted) return;
    const layouts = surfaces.features.some(feature => String(feature) === 'surface.layouts@1');
    const presentation = surfaces.present(surface, {
      anchor: anchor.current, context, signal, ...(layouts ? { layout } : {}),
    });
    mounted.current = { handle: presentation, context };
    return () => {
      mounted.current = null;
      // 宿主单独挂载 React 根，等当前提交结束再卸载。
      queueMicrotask(() => { void presentation.dispose(); });
    };
    // 同一个锚点换目标时沿用呈现，由下面的 effect 更新上下文。
  }, [active, surfaces, surface, signal, layout]);
  useLayoutEffect(() => {
    const presentation = mounted.current;
    if (presentation && presentation.context !== context && !signal.aborted) {
      presentation.handle.updateContext(context);
      presentation.context = context;
    }
  }, [context, signal]);
  return active ? anchor : null;
}
