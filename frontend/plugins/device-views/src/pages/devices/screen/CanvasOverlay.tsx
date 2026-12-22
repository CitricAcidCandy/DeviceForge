import { useLayoutEffect, useRef } from 'react';
import type { HostContext, SurfacePresentationHandle } from '@deviceforge/plugin-sdk';
import { CANVAS_OVERLAY_SURFACE, supportsCanvasLayouts } from '../../../canvas-surfaces.ts';

interface CanvasOverlayProps {
  context: HostContext;
  canvasId: string;
  signal: AbortSignal;
  size: { width: number; height: number };
  streaming: boolean;
}

export function CanvasOverlay({ context, canvasId, signal, size: { width, height }, streaming }: CanvasOverlayProps) {
  const surfaces = context.extensions?.surfaces;
  const anchor = useRef<HTMLDivElement>(null);
  const presentation = useRef<SurfacePresentationHandle | null>(null);
  const enabled = !!surfaces?.define && supportsCanvasLayouts(surfaces) && !signal.aborted &&
    Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0;

  useLayoutEffect(() => {
    if (!enabled || !anchor.current || !surfaces) return;
    const dispose = () => {
      const handle = presentation.current;
      presentation.current = null;
      try { void handle?.dispose(); } catch { /* 宿主可能已随作用域释放。 */ }
    };
    signal.addEventListener('abort', dispose, { once: true });
    return () => {
      signal.removeEventListener('abort', dispose);
      dispose();
    };
  }, [enabled, surfaces, signal, canvasId]);

  useLayoutEffect(() => {
    if (!enabled || !anchor.current || !surfaces || signal.aborted) return;
    const value = { canvasId, width, height, streaming };
    try {
      if (presentation.current) presentation.current.updateContext(value);
      else presentation.current = surfaces.present(CANVAS_OVERLAY_SURFACE, {
        anchor: anchor.current, context: value, signal, layout: 'overlay',
      });
    } catch { /* 标注不可用时保留原画面与输入。 */ }
  }, [enabled, surfaces, signal, canvasId, width, height, streaming]);

  // 与 object-contain 的可见画面同尺寸。即使贡献内部主动开启指针事件，也不能抢占手势或焦点。
  return enabled ? <div inert aria-hidden="true" data-canvas-overlay=""
    style={{ position: 'absolute', inset: 0, pointerEvents: 'none', containerType: 'size',
      display: 'grid', placeItems: 'center', overflow: 'hidden', zIndex: 1 }}>
    <div ref={anchor} style={{ position: 'relative', contain: 'strict', overflow: 'hidden',
      width: `min(100cqw, ${100 * width / height}cqh)`, height: `min(100cqh, ${100 * height / width}cqw)` }} />
  </div> : null;
}
