import { useRef, useState } from 'react';
import type { CSSProperties, PointerEvent, ReactNode, Ref } from 'react';
import { cn } from '../../../ui.tsx';
import { readStoredZoom, storeZoom } from './preferences.ts';
import { StudioFrame, studioFrameSize, type StudioControls } from './StudioStage.tsx';

/* 画面缩放的取值范围与存档键：拖动画面四角的弧线来改。 */
export const ZOOM_MIN = 0.6;
export const ZOOM_MAX = 3;
const ZOOM_STEP = 0.05;
/* 四个角各自往外拖才是放大：左下角往左、往下拖就是放大。 */
const CORNERS = {
  nw: [-1, -1],
  ne: [1, -1],
  sw: [-1, 1],
  se: [1, 1],
} as const;
type Corner = keyof typeof CORNERS;
/*
 * 四角弧线：半径 = 机身圆角 + 外扩 8px，和机身四个角的弧度同心同曲率（竖屏 26+8=34，横屏 20+8=28）。
 * 只有描边本身收指针事件（pointer-events: stroke），所以不会挡住画面四角。
 * 旋转 90° 就把同一条弧线交给下一个角，不用画四份路径。
 */
const CORNER_STYLE: Record<Corner, string> = {
  nw: '-left-2 -top-2 cursor-nwse-resize',
  ne: '-right-2 -top-2 rotate-90 cursor-nesw-resize',
  se: '-right-2 -bottom-2 rotate-180 cursor-nwse-resize',
  sw: '-left-2 -bottom-2 rotate-[270deg] cursor-nesw-resize',
};

export function useMediaStage() {
  const stage = useRef<HTMLDivElement>(null);
  function toggleFullscreen(): void {
    const target = stage.current;
    if (!target) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void target.requestFullscreen?.().catch(() => undefined);
  }
  const [zoom, setZoom] = useState(() => readStoredZoom(ZOOM_MIN, ZOOM_MAX));
  const zoomTo = (value: number) => {
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value * 100) / 100));
    setZoom(next);
    try {
      storeZoom(next);
    } catch {
      /* 隐私模式下写不进去，只影响下次进入的默认值 */
    }
  };
  const stageClass = (orientation: string) => cn(
    'relative col-start-1 row-start-1 flex min-h-0 min-w-0 overflow-hidden px-4 @max-[680px]/device-screen:pt-[39px] @max-[680px]/device-screen:px-1',
    zoom > 1 || orientation === 'landscape' ? 'pt-[60px]' : 'pt-[22px]',
  );
  return { stage, stageClass, toggleFullscreen, zoom, zoomTo };
}

export function MediaFrame({ studio, zoom, zoomTo, videoSize, orientation, setDeviceFrame, showSessionControls, children }: {
  studio: Pick<StudioControls, 'actionTarget'> | undefined;
  zoom: number;
  zoomTo: (value: number) => void;
  videoSize?: { width: number; height: number } | null;
  orientation: string;
  setDeviceFrame?: Ref<HTMLDivElement>;
  showSessionControls?: boolean;
  children: ReactNode;
}) {
  const [resizing, setResizing] = useState(false);
  const zoomDrag = useRef<{ x: number; y: number; base: number; span: number; corner: Corner } | null>(
    null,
  );
  /**
   * 四角弧线：每个角只认自己那一侧的位移——左下角往左、往下拖是放大，其余同理。
   * 位移投影到该角的外向对角线上，再按当前画面高度折算成倍数，大画面也不会一拖就失控。
   * 双击回到 100%，方向键微调。
   */
  function zoomPointer(
    event: PointerEvent<HTMLSpanElement>,
    type: 'down' | 'move' | 'up',
    corner: Corner,
  ) {
    if (type === 'down') {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      const frame = event.currentTarget.closest('.media-frame');
      zoomDrag.current = {
        x: event.clientX,
        y: event.clientY,
        base: zoom,
        span: frame instanceof HTMLElement ? frame.getBoundingClientRect().height : 0,
        corner,
      };
      setResizing(true);
      return;
    }
    const drag = zoomDrag.current;
    if (!drag) return;
    if (type === 'up') {
      zoomDrag.current = null;
      setResizing(false);
      return;
    }
    const [signX, signY] = CORNERS[drag.corner];
    const outward = signX * (event.clientX - drag.x) + signY * (event.clientY - drag.y);
    const gain = Math.min(560, Math.max(240, drag.span * 0.62));
    zoomTo(drag.base + outward / gain);
  }
  type ScreenStyle = CSSProperties & { [name: `--${string}`]: string | undefined };
  const frameStyle: ScreenStyle = {
    '--frame-zoom': String(zoom),
    ...(studio ? studioFrameSize(videoSize, zoom) : videoSize
      ? {
          '--frame-ratio': String(videoSize.width / videoSize.height),
          '--frame-fit-inv': String(videoSize.height / videoSize.width),
        }
      : {}),
  };
  return (
    <div
      className={cn('media-canvas-area p-2.5', studio && 'relative mb-[89px] @max-[680px]/device-screen:mb-[49px]', studio && (!studio.actionTarget || showSessionControls) && 'mb-[150px]!', studio && zoom <= 1 && '[overflow:var(--canvas-fit-overflow,visible)]!')}
      style={studio ? { marginTop: 'var(--canvas-top, 0px)', marginRight: 'var(--canvas-right, 0px)' } : undefined}
    >
      <div
        ref={setDeviceFrame}
        className={cn('media-frame group/frame', studio && 'h-[var(--studio-frame-height)]! w-[var(--studio-frame-width)]! rounded-[40px]! border-0! bg-transparent! p-0! shadow-none!')}
        data-orientation={orientation}
        data-live={videoSize ? 'true' : 'false'}
        style={frameStyle}
      >
        {studio && <StudioFrame />}
        <div className={cn('media-frame-screen', studio && 'inset-[var(--studio-screen-inset)]! rounded-[33px]! bg-black! bg-none!')}>
          {children}
        </div>
        {/*
          四角弧线：画在机身外侧的留白里，四段四分之一圆各自朝外，跟机身弧度同向。
          拖动改大小，双击回到自适应；键盘焦点落在这一组上，方向键微调。
        */}
        <div
          className={cn('group/corners pointer-events-none absolute inset-0 z-[5] touch-none outline-none focus-visible:outline-2 focus-visible:outline-offset-6 focus-visible:outline-ring', studio && 'opacity-0 hover:opacity-100 focus-visible:opacity-100 data-[dragging=true]:opacity-100')}
          role="slider"
          tabIndex={0}
          aria-label="拖动调整画面缩放"
          aria-valuemin={Math.round(ZOOM_MIN * 100)}
          aria-valuemax={Math.round(ZOOM_MAX * 100)}
          aria-valuenow={Math.round(zoom * 100)}
          aria-valuetext={`${Math.round(zoom * 100)}%`}
          title={`拖动四角弧线调整画面大小 · 双击复位（当前 ${Math.round(zoom * 100)}%）`}
          data-dragging={resizing ? 'true' : undefined}
          onDoubleClick={() => zoomTo(1)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
              event.preventDefault();
              zoomTo(zoom + ZOOM_STEP);
            } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
              event.preventDefault();
              zoomTo(zoom - ZOOM_STEP);
            } else if (event.key === '0' || event.key === 'Home') {
              event.preventDefault();
              zoomTo(1);
            }
          }}
        >
          {(Object.keys(CORNERS) as Corner[]).map((corner) => (
            <span
              key={corner}
              data-corner={corner}
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute size-[34px] touch-none text-ghost transition-colors duration-150',
                studio ? 'size-12' : 'group-data-[orientation=landscape]/frame:size-[28px]',
                'group-hover/frame:text-muted-foreground',
                'hover:text-primary group-focus-visible/corners:text-primary group-data-[dragging=true]/corners:text-primary',
                CORNER_STYLE[corner],
              )}
              onPointerDown={(event) => zoomPointer(event, 'down', corner)}
              onPointerMove={(event) => zoomPointer(event, 'move', corner)}
              onPointerUp={(event) => zoomPointer(event, 'up', corner)}
              onPointerCancel={(event) => zoomPointer(event, 'up', corner)}
            >
              {/*
                白芯 + 灰边：粗描边打底、细白描边压中间。
                尺寸走行内 width/height：全局 svg { width:1.1em } 是未分层规则，会盖住 size-* 工具类。
              */}
              <svg
                viewBox="0 0 34 34"
                fill="none"
                aria-hidden="true"
                style={{ width: '100%', height: '100%' }}
                className="overflow-visible"
              >
                <path
                  d="M0 34A34 34 0 0 1 34 0"
                  stroke="currentColor"
                  strokeWidth={4}
                  strokeLinecap="round"
                  pointerEvents="stroke"
                />
                <path
                  d="M0 34A34 34 0 0 1 34 0"
                  stroke="#ffffff"
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  pointerEvents="none"
                />
              </svg>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
