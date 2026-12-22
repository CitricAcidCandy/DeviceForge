import { createElement, useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { Artifact, HostContext } from '@deviceforge/plugin-sdk';
import { fileSurfaces } from './surfaces.ts';

export function ArtifactSurface({ host, metadata, kind }: {
  host: HostContext; metadata: Artifact; kind: keyof typeof fileSurfaces;
}) {
  const surfaces = host.extensions?.surfaces;
  const { signal } = host;
  const ref = fileSurfaces[kind];
  const { id: artifactId, filename, mediaType } = metadata;
  const anchor = useRef<HTMLDivElement>(null);
  const subscribe = useCallback((notify: () => void) => {
    if (!surfaces?.define || signal.aborted) return () => {};
    const release = surfaces.subscribe(notify);
    return () => { void release(); };
  }, [surfaces, signal]);
  const active = useSyncExternalStore(subscribe, () => !signal.aborted && !!surfaces?.define &&
    surfaces.list(ref, { artifactId, filename, mediaType }).some((entry) => entry.state === 'active'), () => false);

  useLayoutEffect(() => {
    if (!active || !anchor.current || !surfaces || signal.aborted) return;
    const layout: 'menu' | 'tabs' = kind === 'actions' ? 'menu' : 'tabs';
    const layouts = surfaces.features.some((feature) => String(feature) === 'surface.layouts@1');
    const handle = surfaces.present(ref, {
      anchor: anchor.current, context: { artifactId, filename, mediaType }, signal,
      ...(layouts ? { layout } : {}),
    });
    // 宿主可能在锚点内维护独立 React 根，等当前提交完成再卸载。
    return () => { void Promise.resolve().then(handle.dispose).catch(() => undefined); };
  }, [active, surfaces, ref, kind, signal, artifactId, filename, mediaType]);

  return active ? createElement('div', { key: artifactId, ref: anchor, className: 'min-w-0 max-w-full empty:hidden' }) : null;
}
