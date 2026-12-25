import type { HighlightAnimation } from '../plugin-sdk/index.ts';
import { composedParent } from './control-shadow.ts';

type FeedbackState = 'pending' | 'playing' | 'finished' | 'cancelled' | 'lost';
const duration = 1500;
const rebindGrace = 500;
const overlay = 'dialog[data-deviceforge-overlay][open]';

/** Composite translucent button backgrounds over their ancestors, including CSS Color 4 values. */
function contrastColor(node: HTMLElement) {
  const doc = node.ownerDocument, view = doc.defaultView;
  const fallback = view?.matchMedia?.('(prefers-color-scheme: dark)').matches ? '#58ffc1' : '#004cdb';
  if (!view?.CanvasRenderingContext2D) return fallback;
  const canvas = doc.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d');
  if (!ctx) return fallback;
  const backgrounds: string[] = [];
  for (let el: HTMLElement | null = node; el; el = composedParent(el)) {
    const color = view.getComputedStyle(el).backgroundColor;
    backgrounds.push(color);
    if (/^rgb\([\d, ]+\)$/.test(color)) break;
  }
  ctx.fillStyle = fallback === '#004cdb' ? 'white' : 'black';
  ctx.fillRect(0, 0, 1, 1);
  for (const color of backgrounds.reverse()) {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
  }
  const rgb = ctx.getImageData(0, 0, 1, 1).data;
  const linear = (v: number) => v <= 10 ? v / 3294.6 : ((v / 255 + .055) / 1.055) ** 2.4;
  const luminance = .2126 * linear(rgb[0]!) + .7152 * linear(rgb[1]!) + .0722 * linear(rgb[2]!);
  return luminance < .22 ? '#58ffc1' : luminance < .44 ? '#002b89' : '#004cdb';
}

/** 宿主独占一个反馈会话。定位框跟随布局，不改目标样式或焦点。 */
export function createRevealFeedback() {
  let cancel: (() => void) | undefined;

  function show(node: HTMLElement, effect: HighlightAnimation, lifetime: AbortSignal,
    find?: () => HTMLElement | undefined, update?: (state: FeedbackState) => void) {
    cancel?.();
    const doc = node.ownerDocument;
    const view = doc.defaultView;
    let state: FeedbackState | undefined;
    let frame: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let target: HTMLElement | undefined;
    let layer: HTMLElement | undefined;
    let ring: Animation | undefined;
    let motion: Animation | undefined;
    let missingSince: number | undefined;
    let started: number | undefined;

    function report(next: FeedbackState) {
      if (state === next) return;
      state = next;
      update?.(next);
    }

    function detach() {
      layer?.remove();
      layer = undefined;
      if (ring) {
        ring.onfinish = null;
        ring.cancel();
        ring = undefined;
      }
      motion?.cancel();
      motion = undefined;
      target = undefined;
    }

    function end(result: 'finished' | 'cancelled' | 'lost') {
      if (cancel !== stop) return;
      cancel = undefined;
      lifetime.removeEventListener('abort', stop);
      if (frame !== undefined) view?.cancelAnimationFrame(frame);
      clearTimeout(timer);
      detach();
      report(result);
    }
    function stop() { end('cancelled'); }

    function attach(current: HTMLElement, now: number) {
      target = current;
      started ??= now;
      const style = view?.getComputedStyle(current);
      const color = contrastColor(current);
      const reduced = view?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      // 无布局时保留旧版节点动画，兼容只提供 animate 的嵌入环境。
      const rect = current.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        layer = doc.createElement('div');
        layer.dataset.deviceforgeReveal = effect;
        layer.setAttribute('aria-hidden', 'true');
        Object.assign(layer.style, {
          position: 'fixed', pointerEvents: 'none', zIndex: '2147483647',
          boxSizing: 'border-box', border: '3px solid ' + color,
          borderRadius: style?.borderRadius || '4px', boxShadow: '0 0 8px ' + color + '99',
        });
        (current.closest('dialog[open], [popover]') ?? doc.fullscreenElement ?? doc.body).append(layer);
      } else if (current.animate) {
        const border = { outline: '2px solid ' + color, outlineOffset: '-2px' };
        ring = current.animate([border, { ...border, offset: 0.67 }, { ...border, outline: '2px solid transparent' }],
          { duration, easing: 'ease-out' });
        const animation = ring;
        ring.onfinish = () => { if (ring === animation) end('finished'); };
      }
      const surface = layer ?? current;
      if (!reduced && effect !== 'outline') {
        motion = surface.animate?.(effect === 'shake'
          ? { translate: ['0', '-4px', '4px', '-2px', '2px', '0'] }
          : { scale: ['1', '1.05', '1'] }, { duration: 420, easing: 'ease-in-out', composite: 'add' });
      }
    }

    function tick() {
      if (cancel !== stop) return;
      const now = view?.performance.now() ?? performance.now();
      if (doc.querySelector(overlay)) {
        detach();
        started = undefined;
        missingSince = undefined;
        report('pending');
      } else {
        let current: HTMLElement | undefined;
        try { current = find ? find() : node; }
        catch { return end('lost'); }
        if (cancel !== stop) return;
        if (!current?.isConnected || current.ownerDocument !== doc ||
            current.closest('[hidden],[aria-hidden="true"]') ||
            current.checkVisibility?.({ visibilityProperty: true }) === false) {
          detach();
          missingSince ??= now;
          if (now - missingSince >= rebindGrace) return end('lost');
          report('pending');
        } else {
          missingSince = undefined;
          if (current !== target) {
            detach();
            if (state !== undefined || current !== node)
              current.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
            if (cancel !== stop) return;
            attach(current, now);
          }
          const elapsed = now - (started ?? now);
          if (elapsed >= duration) return end('finished');
          if (layer) {
            const rect = current.getBoundingClientRect();
            Object.assign(layer.style, {
              left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px',
              opacity: String(Math.min(1, (duration - elapsed) / 500)),
            });
          }
          report('playing');
        }
      }
      if (cancel !== stop) return;
      if (view?.requestAnimationFrame) frame = view.requestAnimationFrame(tick);
      else timer = setTimeout(tick, 32);
    }

    cancel = stop;
    if (lifetime.aborted) return stop();
    lifetime.addEventListener('abort', stop, { once: true });
    tick();
  }
  return { show, cancel: () => cancel?.() };
}
