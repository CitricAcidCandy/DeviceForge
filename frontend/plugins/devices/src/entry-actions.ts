import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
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
  layout: 'menu' | 'toolbar', signal = host.signal) {
  const surfaces = host.extensions?.surfaces;
  const anchor = useRef<HTMLDivElement>(null);
  const current = useRef<{ handle: SurfacePresentationHandle; context: JsonValue } | null>(null);
  const subscribe = useCallback((notify: () => void) => {
    if (!surfaces?.define || signal.aborted) return () => {};
    const release = surfaces.subscribe(notify);
    signal.addEventListener('abort', notify, { once: true });
    return () => {
      signal.removeEventListener('abort', notify);
      void release();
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
    current.current = { handle: presentation, context };
    return () => {
      current.current = null;
      // 宿主单独挂载 React 根，等当前提交结束再卸载。
      queueMicrotask(() => { void presentation.dispose(); });
    };
    // 同一个锚点换目标时沿用呈现，由下面的 effect 更新上下文。
  }, [active, surfaces, surface, signal, layout]);
  useLayoutEffect(() => {
    const mounted = current.current;
    if (mounted && mounted.context !== context && !signal.aborted) {
      mounted.handle.updateContext(context);
      mounted.context = context;
    }
  }, [context, signal]);
  return active ? anchor : null;
}
