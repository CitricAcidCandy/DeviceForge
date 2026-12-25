import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { FrameShare, useFrameRecording } from './FrameShare.tsx';
import { useAutoProjection } from '../../../auto-projection.ts';
import { Keyboard, SendHorizontal } from 'lucide-react';
import type { DeviceScreenSource, FrameRequest, ScreenPoint } from '@deviceforge/devices/model';
import { cn, EmptyState, useBlobUrl } from '../../../ui.tsx';
import type { Capture } from './CaptureStack.tsx';
import { MediaFrame, useMediaStage } from './MediaFrame.tsx';
import { StudioActions, StudioSample, type StudioControls } from './StudioStage.tsx';
import type { HostContext } from '@deviceforge/plugin-sdk';
import { useFrameApplications } from './FrameApplications.tsx';
import { StudioDock } from './StudioDock.tsx';
import { deviceIdentity } from '../../../contracts.ts';
import { supportsCanvasLayouts } from '../../../canvas-surfaces.ts';
import { CanvasOverlay } from './CanvasOverlay.tsx';
import { useCanvasTools, type CanvasToolsProps } from './CanvasTools.tsx';
import { canUseSourceInput } from './canvas-tools-model.ts';

function SourceCanvasTools(props: Pick<CanvasToolsProps, 'context' | 'canvasId' | 'reference' | 'signal' | 'stage' | 'mode' | 'streaming'> & {
  interactive: boolean;
}) {
  const { context, reference, signal, interactive } = props;
  const tools = useCanvasTools({
    ...props, active: true,
    input: () => interactive && !signal.aborted && canUseSourceInput(context.devices?.snapshot(), reference),
    // 帧来源能处理手势，不代表持有会话控制权。
    control: () => false,
  });
  return tools.buttons;
}

export function SourceScreen({ context, screenInstanceId, source, studio, signal: lifetime, device }: {
  context: HostContext; screenInstanceId: string;
  source: DeviceScreenSource; studio: Pick<StudioControls, 'actionTarget' | 'pages' | 'dock'>; signal: AbortSignal; device: string;
}) {
  const applications = useFrameApplications(context, device, screenInstanceId, source);
  const captureId = useRef(0);
  const moreRef = useRef<HTMLButtonElement>(null);
  const { stage, stageClass, toggleFullscreen, zoom, zoomTo } = useMediaStage();
  const [shots, setShots] = useState<Capture[]>([]);
  const [preview, setPreview] = useState<Blob | null>(null);
  const url = useBlobUrl(preview);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [live, setLive] = useState<'off' | 'starting' | 'playing' | 'stopping'>('off');
  const canvas = useRef<HTMLCanvasElement>(null);
  const allowShare = !!source.stream && source.shareable !== false;
  const allowRecord = !!source.stream && source.recordable !== false;
  const recording = useFrameRecording(canvas, allowRecord && live === 'playing', setError);
  const keyboard = useRef<HTMLInputElement>(null);
  const [keyFocus, setKeyFocus] = useState(false);
  const direct = live === 'playing' ? source.keyboard : undefined;
  useLayoutEffect(() => {
    setKeyFocus(false);
    if (!direct) return;
    const release = () => { direct.release(); canvas.current?.blur(); setKeyFocus(false); };
    window.addEventListener('blur', release);
    return () => { window.removeEventListener('blur', release); direct.release(); };
  }, [direct]);
  const composing = useRef(false);
  const [draft, setDraft] = useState('');
  const clearText = () => { composing.current = false; setDraft(''); };
  const stream = useRef<AbortController | null>(null);
  const pending = useRef<AbortController | null>(null);
  const down = useRef<(ScreenPoint & { id: number }) | null>(null);
  const cancelInput = () => { pending.current?.abort(); pending.current = null; setBusy(false); };
  const reset = () => {
    clearText();
    stream.current?.abort(); stream.current = null; setLive('off');
    cancelInput();
    down.current = null;
    setError(''); setPreview(null); setSize(null);
  };
  useLayoutEffect(() => {
    reset(); setShots([]);
    return () => {
      pending.current?.abort(); pending.current = null;
      stream.current?.abort(); stream.current = null;
    };
  }, [source]);
  async function start() {
    if (!source.stream || stream.current || pending.current || lifetime.aborted) return;
    const surface = canvas.current, ctx = surface?.getContext('2d');
    if (!surface || !ctx) { setError('当前浏览器无法绘制视频'); return; }
    reset();
    const controller = new AbortController();
    stream.current = controller;
    const signal = AbortSignal.any([controller.signal, lifetime]);
    setLive('starting');
    let ready = false;
    try {
      await source.stream(frame => {
        if (signal.aborted) return;
        const w = frame.displayWidth, h = frame.displayHeight;
        if (!w || !h || w > 8192 || h > 8192) throw new Error('投屏尺寸无效');
        if (!ready || surface.width !== w || surface.height !== h) {
          clearText();
          surface.width = w; surface.height = h; down.current = null;
          setSize({ width: w, height: h }); setLive('playing'); ready = true;
        }
        ctx.drawImage(frame, 0, 0, w, h);
      }, signal);
    } catch (cause) {
      if (stream.current === controller) setError(cause instanceof Error ? cause.message : '投屏失败');
    } finally {
      if (stream.current === controller) {
        clearText();
        cancelInput();
        stream.current = null; down.current = null;
        surface.width = 0; setLive('off'); setSize(null);
      }
    }
  }
  useAutoProjection(!!source.stream && !busy && live === 'off', live !== 'off', start);
  async function run(request: FrameRequest, save = false) {
    if (pending.current || lifetime.aborted) return false;
    const controller = new AbortController();
    pending.current = controller;
    const signal = AbortSignal.any([controller.signal, lifetime]);
    setBusy(true); setError('');
    try {
      const frame = await request(signal, live === 'playing');
      signal.throwIfAborted();
      if (!frame) return true;
      if (!['image/jpeg', 'image/png'].includes(frame.type)) throw new Error('设备返回了不支持的画面格式');
      if (save) {
        const id = String(++captureId.current);
        const name = 'screenshot-' + id + (frame.type === 'image/png' ? '.png' : '.jpeg');
        setShots(previous => [{ id, name, device, blob: frame }, ...previous].slice(0, 10));
      }
      if (live === 'off') setPreview(frame);
      return true;
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : '操作未完成，请刷新截图核对');
      return false;
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(false); }
    }
  }
  const keyBlocked = busy ? '操作中' : live === 'playing' ? null : !url || error ? '请先截图或开始投屏' : null;
  const interactive = !keyBlocked && typeof source.gesture === 'function';
  const surfaces = context.extensions?.surfaces;
  const selection = surfaces?.define && supportsCanvasLayouts(surfaces) && !lifetime.aborted
    ? context.devices?.snapshot().selection : null;
  const reference = selection && deviceIdentity(selection) === device ? selection : null;
  const sendText = async () => {
    if (!source.focusedText || live !== 'playing' || !draft || busy || composing.current) return;
    if (await run(source.focusedText(draft))) setDraft(current => current === draft ? '' : current);
  };
  type Surface = HTMLCanvasElement | HTMLImageElement;
  const gestures = {
    className: 'media-canvas absolute inset-0 size-full select-none object-contain' + (interactive ? ' touch-none cursor-crosshair' : ''),
    onPointerDown(event: PointerEvent<Surface>) {
      if (!interactive || !event.isPrimary || event.button !== 0) return;
      if (direct && event.currentTarget === canvas.current) {
        direct.release();
        event.currentTarget.focus({ preventScroll: true });
      }
      event.currentTarget.setPointerCapture(event.pointerId);
      down.current = { id: event.pointerId, clientX: event.clientX, clientY: event.clientY, timeStamp: event.timeStamp };
    },
    onPointerUp(event: PointerEvent<Surface>) {
      const start = down.current;
      if (start?.id !== event.pointerId) return;
      down.current = null;
      if (!interactive) return;
      const view = event.currentTarget;
      const size = 'naturalWidth' in view ? { width: view.naturalWidth, height: view.naturalHeight } : view;
      const request = source.gesture?.(view.getBoundingClientRect(), size, start, event);
      if (request) {
        if (!direct && event.pointerType === 'mouse' && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 5)
          keyboard.current?.focus({ preventScroll: true });
        void run(request);
      }
    },
    onLostPointerCapture() { down.current = null; }, onPointerCancel() { down.current = null; },
  };
  function toggle() {
    if (!stream.current) { void start(); return; }
    setLive('stopping'); pending.current?.abort(); stream.current.abort();
  }
  const capture = () => void run(source.capture, true);
  const canCapture = !busy && (live === 'off' || live === 'playing');
  const keys = Object.fromEntries(Object.entries(source.keys ?? {}).filter(([, action]) => typeof action === 'function')
    .map(([label, action]) => [label, () => void run(action)]));
  const orientation = size && size.width > size.height ? 'landscape' : 'portrait';
  const resolution = size ? size.width + ' × ' + size.height : '';
  return <div className="@container/device-screen h-full min-h-0 min-w-0" style={{ containerType: 'size' }}>
    <section className="device-workbench relative grid h-full min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]" data-orientation={orientation}>
      <div ref={stage} className={cn(stageClass(orientation), 'bg-studio-stage')}>
        <StudioActions shots={shots} target={studio.actionTarget} capture={capture} canCapture={canCapture}
          {...(source.stream ? { toggle } : {})} running={live !== 'off'} blocked={null} pending={live === 'stopping' || (live === 'off' && busy)} />
        <div data-source-actions="" className="absolute inset-x-4 top-2 z-10 flex flex-wrap items-center gap-3 text-xs text-studio-legend">
          {error && <span role="alert" className="text-danger">{error}</span>}
          {resolution}
          {direct && <span className="pointer-events-none" aria-live="polite">{keyFocus ? '键盘直连 · Esc 退出' : '点击画面启用键盘'}</span>}
          {allowShare && live === 'playing' && stream.current && <FrameShare canvas={canvas} signal={stream.current.signal} />}
          {reference && <SourceCanvasTools context={context} canvasId={screenInstanceId} reference={reference}
            stage={stage} signal={lifetime} interactive={interactive && !!size} streaming={live === 'playing'}
            mode={live !== 'off' ? 'session' : url ? 'idle' : 'sample'} />}
          {live === 'playing' && source.focusedText && <div className="ml-auto flex min-w-0 items-center gap-2 rounded-full border border-hairline bg-card px-3 py-1 text-studio-black focus-within:ring-1 focus-within:ring-studio-action">
            <Keyboard size={16} aria-hidden="true" />
            <input ref={keyboard} aria-label="设备输入文本" placeholder="输入文字，回车推送" autoComplete="off" spellCheck={false}
              className="min-w-0 max-w-48 bg-transparent py-1 outline-none" value={draft}
              onChange={event => setDraft(event.currentTarget.value)}
              onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
              onKeyDown={event => {
                event.stopPropagation();
                if (event.nativeEvent.isComposing || composing.current || event.keyCode === 229) return;
                if (event.key === 'Enter' && !event.repeat) { event.preventDefault(); void sendText(); }
                if (event.key === 'Escape') { clearText(); event.currentTarget.blur(); }
              }} />
            <button type="button" aria-label="推送文字" title="推送到设备当前输入框" disabled={busy || !draft}
              className="rounded-full p-1 disabled:opacity-40" onClick={() => void sendText()}><SendHorizontal size={15} /></button>
          </div>}
          {live === 'off' && (busy || url) && <button type="button" onClick={reset}>{busy ? '停止等待' : '关闭预览'}</button>}
        </div>
        <MediaFrame studio={studio} zoom={zoom} zoomTo={zoomTo} videoSize={size} orientation={orientation}>
          {source.stream && <canvas {...gestures} ref={canvas} aria-label="设备实时投屏画面" role="img" hidden={live !== 'playing'}
            tabIndex={direct ? 0 : undefined}
            onFocus={() => setKeyFocus(true)}
            onBlur={() => { direct?.release(); setKeyFocus(false); }}
            onKeyDown={event => {
              if (!direct || event.currentTarget !== document.activeElement || event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === 'Escape') {
                event.stopPropagation(); event.preventDefault(); event.currentTarget.blur(); return;
              }
              const result = direct.press(event.nativeEvent);
              if (!result) return;
              event.preventDefault(); event.stopPropagation(); setError('');
              void result.catch(cause => {
                if (source.keyboard === direct && !lifetime.aborted) setError(cause instanceof Error ? cause.message : '键盘输入失败');
              });
            }} />}
          {live === 'starting' && <EmptyState title="正在连接设备画面" />}
          {live === 'off' && (url ? <img {...gestures} key={url} src={url} alt="设备截图" draggable={false}
            onLoad={({ currentTarget }) => setSize({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })}
            onError={() => { reset(); setError('截图无法显示，请重新获取'); }} /> : <StudioSample />)}
          {reference && size && (live === 'playing' || (live === 'off' && url)) &&
            <CanvasOverlay context={context} canvasId={screenInstanceId} size={size} streaming={live === 'playing'} signal={lifetime} />}
        </MediaFrame>
        <StudioDock {...applications} {...(allowRecord ? recording : {})} diagnostics={source.diagnostics} active studio={studio} silver moreRef={moreRef} fullscreen={toggleFullscreen} resolution={resolution}
          {...(Object.keys(keys).length ? { keys } : {})} keyBlocked={keyBlocked} capture={capture} captureBlocked={canCapture ? null : '当前无法截图'} />
      </div>
    </section>
  </div>;
}
