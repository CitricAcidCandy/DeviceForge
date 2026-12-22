import type { HostContext, JsonValue, SurfacePresentationHandle, SurfaceRef } from '@deviceforge/plugin-sdk';
import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react';

export function AutomationSurface({ host, surface, value, layout }: {
  host: HostContext;
  surface: SurfaceRef;
  value: JsonValue;
  layout: 'toolbar' | 'menu' | 'inline';
}) {
  const surfaces = host.extensions?.surfaces, signal = host.signal;
  const anchor = useRef<HTMLDivElement>(null);
  const presentation = useRef<SurfacePresentationHandle | null>(null);
  const subscribe = useCallback((notify: () => void) => {
    if (!surfaces || signal.aborted) return () => {};
    const release = surfaces.subscribe(notify);
    return () => { void release(); };
  }, [surfaces, signal]);
  const available = useSyncExternalStore(subscribe, () => !signal.aborted &&
    Boolean(surfaces?.list(surface, value).some((entry) => entry.state === 'active')));
  const signature = JSON.stringify(value);
  useLayoutEffect(() => {
    if (!available || !surfaces || !anchor.current || signal.aborted) return;
    const context: JsonValue = JSON.parse(signature);
    if (presentation.current) {
      presentation.current.updateContext(context);
      return;
    }
    const supported = surfaces.features.some(feature => String(feature) === 'surface.layouts@1');
    presentation.current = surfaces.present(surface, {
      anchor: anchor.current, context, signal, ...(supported ? { layout } : {}),
    });
  }, [available, surfaces, surface, signal, layout, signature]);
  useLayoutEffect(() => () => {
    const handle = presentation.current;
    presentation.current = null;
    if (handle) void handle.dispose();
  }, [available, surfaces, surface, signal, layout]);
  return available ? <div ref={anchor} className="min-w-0 max-w-full empty:hidden" /> : null;
}
