import type { HighlightAnimation, HighlightOptions, LocationEvent, LocationSession, TargetGeometry } from '../plugin-sdk/index.ts';
import { defaultHighlight, drawHighlight, locationError, validateHighlight } from './location-highlight.ts';
import { measureTarget, mountedTarget } from './location-geometry.ts';
import { createLocationOverlays, createSpotlight } from './location-overlays.ts';
import { composedParent } from './control-shadow.ts';

type FeedbackState = 'pending' | 'playing' | 'finished' | 'cancelled' | 'lost';
type Listener = (geometry: TargetGeometry) => void;
type Access = {
  authorized: boolean;
  valid(): boolean;
  watch?(revoke: () => void): () => void;
  /** 仅宿主传入。每帧按同一所有者、当前代次和各自授权复核唯一绑定，不导航或滚动。 */
  resolveAdditional?(locationId: string): HTMLElement | undefined;
};
const events = ['pointerenter', 'pointerleave', 'focus', 'click'] as const;
const rebindGrace = 500;

// 单会话、单帧循环、一个遮罩；只有主目标驱动会话事件、动画和交互式浮层。
function drawGuidance(node: HTMLElement, parent: HTMLElement, options: HighlightOptions, reduced: boolean,
  effect: HighlightAnimation, access: Access | undefined, current: () => boolean) {
  const shade = createSpotlight(parent, options);
  const primary = drawHighlight(node, parent, options, reduced, effect);
  const companions = new Map<HTMLElement, ReturnType<typeof drawHighlight>>();
  const { magnify: _magnify, ...outline } = options;
  return { parent, reduced,
    position(g: TargetGeometry) {
      const main = primary.position(g);
      const holes = g.occluded ? [] : [main];
      if (!options.additionalLocationIds?.length) return shade?.position(holes);
      const next = new Map<HTMLElement, TargetGeometry>();
      if (!g.occluded && access?.authorized && access.resolveAdditional) {
        for (const id of options.additionalLocationIds) {
          const other = access.resolveAdditional(id);
          if (!current()) return;
          if (other === node || !mountedTarget(other, node.ownerDocument) || next.has(other)) continue;
          const measured = measureTarget(other);
          if (measured.parent === parent && measured.geometry.inViewport && !measured.geometry.occluded)
            next.set(other, measured.geometry);
        }
      }
      for (const [other, ring] of companions) {
        if (!next.has(other)) { ring.remove(); companions.delete(other); }
      }
      for (const [other, geometry] of next) {
        let ring = companions.get(other);
        if (!ring) {
          ring = drawHighlight(other, parent, outline, true, 'outline');
          companions.set(other, ring);
        }
        holes.push(ring.position(geometry));
      }
      shade?.position(holes);
    },
    fade() { primary.fade(); shade?.fade(); for (const ring of companions.values()) ring.fade(); },
    remove() {
      primary.remove(); shade?.remove();
      for (const ring of companions.values()) ring.remove();
      companions.clear();
    },
  };
}

/** 每个工作台只有一个前台定位；插件只拿会话闭包，无法操作下一任的资源。 */
export function createRevealFeedback() {
  let cancel: (() => void) | undefined;
  function show(node: HTMLElement, effect: HighlightAnimation, lifetime: AbortSignal,
    find?: () => HTMLElement | undefined, update?: (state: FeedbackState) => void, access?: Access): LocationSession {
    cancel?.();
    const doc = node.ownerDocument, view = doc.defaultView!;
    const controller = new AbortController();
    const overlays = createLocationOverlays(doc);
    const listeners = new Map<LocationEvent, Set<Listener>>();
    const media = view.matchMedia?.('(prefers-reduced-motion: reduce)');
    let state: FeedbackState | undefined;
    let frame: number | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    let target: HTMLElement | undefined, last: ReturnType<typeof measureTarget> | undefined;
    let visual: ReturnType<typeof drawGuidance> | undefined;
    let missingSince: number | undefined, started: number | undefined, fadeAt: number | undefined;
    let options = defaultHighlight(effect), playing = !access, rebound = false;
    let unwatch: (() => void) | undefined;
    const current = () => cancel === stop && !controller.signal.aborted;
    function report(next: FeedbackState) {
      if (state !== next) { state = next; update?.(next); }
    }
    function emit(type: LocationEvent, snapshot: TargetGeometry) {
      for (const fn of [...listeners.get(type) ?? []]) {
        if (!current()) return;
        try { void Promise.resolve(fn(snapshot)).catch(() => {}); } catch { /* 隔离插件回调 */ }
      }
    }
    function input(event: Event) {
      if (!current() || !last || !target || (access && !access.valid())) return;
      // 捕获阶段也会收到后代自己的 enter/leave；内部移动不算再次进入或离开目标。
      if ((event.type === 'pointerenter' || event.type === 'pointerleave') && event.target !== target) return;
      const type = event.type as LocationEvent;
      if (type === 'pointerenter' && !last.geometry.inViewport) return;
      dismiss(type);
      if (current() && last) emit(type, last.geometry);
    }
    function dismiss(type: LocationEvent) {
      if (playing && options.until === type && fadeAt === undefined && visual) {
        if (media?.matches) finish();
        else { fadeAt = view.performance.now(); visual.fade(); }
      }
    }
    // 仅处理越界装饰：同一棵树，指针在目标内、遮挡元素自身盒外，下一命中恰为目标。
    // 仅淡出，不转发鼠标、不伪造目标事件、不改变原有点击区域。
    let decoration: Element | null = null;
    function overDecoration(event: Event) {
      if (!current() || !decoration || event.target !== decoration || !target || !last || !event.isTrusted) return;
      const { clientX: x, clientY: y } = event as PointerEvent;
      const r = last.geometry.visibleRect;
      if (x < r.x || x >= r.x + r.width || y < r.y || y >= r.y + r.height) return;
      const b = decoration.getBoundingClientRect();
      if (x >= b.left && x < b.right && y >= b.top && y < b.bottom) return;
      const tree = target.getRootNode() as Document | ShadowRoot;
      const stack = tree.elementsFromPoint(x, y);
      if (stack[0] === decoration && stack[1] === target) dismiss('pointerenter');
    }
    function trackDecoration(next: Element | null) {
      if (decoration === next) return;
      decoration?.removeEventListener('pointermove', overDecoration);
      decoration = next;
      decoration?.addEventListener('pointermove', overDecoration, { passive: true });
    }
    function clearVisual() { visual?.remove(); visual = undefined; }
    function detach() {
      if (target) for (const type of events) target.removeEventListener(type, input, true);
      trackDecoration(null);
      target = undefined;
      clearVisual(); overlays.hide();
    }
    function end(result: 'finished' | 'cancelled' | 'lost') {
      if (!current()) return;
      cancel = undefined;
      lifetime.removeEventListener('abort', stop);
      view.removeEventListener('keydown', escape, true);
      view.removeEventListener('pagehide', stop);
      if (frame !== undefined) view.cancelAnimationFrame(frame);
      clearTimeout(timer);
      unwatch?.(); detach(); listeners.clear(); last = undefined;
      report(result); controller.abort(); overlays.dispose();
    }
    function stop() { end('cancelled'); }
    function finish() {
      playing = false; fadeAt = undefined; clearVisual(); report('finished');
      if (!access) end('finished');
    }
    function escape(e: KeyboardEvent) { if (!e.isComposing && e.key === 'Escape') stop(); }
    function refresh() {
      if (!current()) return;
      if (access && !access.valid()) return stop();
      const now = view.performance.now();
      if (fadeAt !== undefined && now - fadeAt >= 160) finish();
      if (!current()) return;
      const next = find ? find() : node;
      if (!current()) return;
      if (!mountedTarget(next, doc)) {
        detach();
        missingSince ??= now;
        if (now - missingSince >= rebindGrace) {
          if (last) emit('lost', Object.freeze({ ...last.geometry, mounted: false, inViewport: false, occluded: false,
            visibleRect: Object.freeze({ x: 0, y: 0, width: 0, height: 0 }) }));
          return end('lost');
        }
        if (playing) report('pending');
        return;
      }
      missingSince = undefined;
      if (target !== next) {
        rebound = !!last;
        detach(); target = next;
        for (const type of events) target.addEventListener(type, input, true);
      }
      const before = last;
      const measurement = measureTarget(next);
      last = measurement;
      const obstruction = measurement.blocker;
      trackDecoration(playing && options.until === 'pointerenter' && obstruction &&
        !obstruction.matches('button,a,input,select,textarea,[role],[tabindex],body,html') ? obstruction : null);
      const { geometry: g, parent } = measurement;
      const prior = before?.geometry;
      const dialog = [...doc.querySelectorAll('dialog[data-deviceforge-overlay][open]')]
        .filter(el => {
          if (el.getAttribute('aria-modal') === 'true') return true;
          try { return el.matches(':modal'); } catch { return false; }
        }).at(-1);
      let blocked = !!dialog;
      for (let el: HTMLElement | null = next; blocked && el; el = composedParent(el)) if (el === dialog) blocked = false;
      if (blocked || !g.inViewport) {
        clearVisual(); overlays.hide();
        if (playing) report('pending');
      } else {
        overlays.place(g, parent);
        if (playing && fadeAt === undefined) {
          started ??= now;
          const reduced = !!media?.matches;
          if (!visual || visual.parent !== parent || visual.reduced !== reduced) {
            clearVisual(); visual = drawGuidance(next, parent, options, reduced, effect, access, current);
          }
          visual.position(g);
          if (!current()) return;
          report('playing');
        }
      }
      if (playing && started !== undefined && options.duration !== undefined && now - started >= options.duration) finish();
      if (rebound) { rebound = false; emit('remount', g); }
      if (!prior || prior.inViewport !== g.inViewport || prior.occluded !== g.occluded) emit('visible', g);
      if (prior && (prior.x !== g.x || prior.y !== g.y)) emit('move', g);
      if (prior && (prior.width !== g.width || prior.height !== g.height || prior.scale !== g.scale || prior.devicePixelRatio !== g.devicePixelRatio)) emit('resize', g);
      if (before && before.scroll !== measurement.scroll) emit('scroll', g);
    }
    function tick() {
      try { refresh(); } catch { return end('lost'); }
      if (!current()) return;
      if (view.requestAnimationFrame) frame = view.requestAnimationFrame(tick);
      else timer = setTimeout(tick, 32);
    }
    function check(privileged = false) {
      if (!current()) throw locationError('session_disposed');
      if (access && !access.valid()) { stop(); throw locationError('permission_denied'); }
      if (privileged && !access?.authorized) throw locationError('permission_denied');
    }
    function play(input: HighlightOptions) {
      check(); let validated = validateHighlight(input); check();
      if (validated.additionalLocationIds?.length) {
        check(true);
        if (!access?.resolveAdditional) throw locationError('unavailable');
      }
      if (!access?.authorized && validated.magnify && validated.magnify.mode !== 'region') {
        // 未授权调用者只允许放大轮廓，不复制任何目标图形。
        validated = { ...validated, magnify: { mode: 'region', scale: validated.magnify.scale } };
      }
      options = validated; started = fadeAt = undefined; clearVisual(); playing = true;
      report('pending');
      if (target && last?.geometry.inViewport) {
        try { refresh(); } catch { end('lost'); throw locationError('unavailable'); }
      }
    }
    const session: LocationSession = {
      signal: controller.signal, get authorized() { return current() && !!access?.authorized && access.valid(); },
      async highlight(input = {}) { play(input); },
      async update(patch) { play({ ...options, ...patch }); },
      async replay() { play(options); },
      async stop() { if (current()) finish(); },
      async dispose() { stop(); },
      geometry() {
        check(true);
        if (!target?.isConnected || !last) throw locationError('not_mounted');
        return last.geometry;
      },
      on(type, listener) {
        check(true);
        if (![...events, 'move','resize','scroll','visible','lost','remount'].includes(type) || typeof listener !== 'function')
          throw locationError('invalid_options');
        const group = listeners.get(type) ?? new Set<Listener>();
        if (group.size >= 32) throw locationError('limit_exceeded');
        group.add(listener); listeners.set(type, group);
        return () => { group.delete(listener); };
      },
      async overlay(input) { check(true); return overlays.open(input); },
    };
    cancel = stop;
    lifetime.addEventListener('abort', stop, { once: true });
    view.addEventListener('keydown', escape, true);
    view.addEventListener('pagehide', stop);
    if (lifetime.aborted) stop();
    else {
      try {
        unwatch = access?.watch?.(stop);
        if (current()) tick(); else unwatch?.();
      } catch (error) { stop(); throw error; }
    }
    return Object.freeze(session);
  }
  return { show, cancel: () => cancel?.() };
}
