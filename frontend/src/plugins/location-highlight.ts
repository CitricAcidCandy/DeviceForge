import type { HighlightAnimation, HighlightOptions, HighlightStep, TargetGeometry } from '../plugin-sdk/index.ts';
import { composedParent } from './control-shadow.ts';

export function locationError(code: string) { return Object.assign(new Error(code), { code }); }
export function defaultHighlight(effect: HighlightAnimation): HighlightOptions {
  return { until: 'pointerenter', borderWidth: 4, glow: true, padding: 3,
    animation: effect === 'outline' ? [] : [
      ...(effect === 'shake' ? [{ type: 'scale' as const, scale: 1.1, duration: 180 }] : []),
      { type: effect, duration: 420 }, { type: 'breathe', duration: 1900, iterations: 'infinite' },
    ] };
}

// 只接受数值和受限颜色，不将调用方提供的 CSS、URL、任意 Keyframe 或 DOM 写入宿主。
export function validateHighlight(input: HighlightOptions): HighlightOptions {
  const invalid = () => { throw locationError('invalid_options'); };
  const number = (v: unknown, min: number, max: number) => {
    if (v !== undefined && (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max)) invalid();
  };
  const color = (v: unknown) => {
    if (typeof v !== 'string' || !/^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|var\(--[a-z][\w-]{0,63}\))$/i.test(v)) invalid();
  };
  try {
    const o = structuredClone(input);
    const record = (v: unknown) => !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
    if (!record(o)) invalid();
    number(o.borderWidth, 1, 16); number(o.padding, 0, 32); number(o.inset, 0, 32);
    number(o.radius, 0, 512); number(o.opacity, 0, 1); number(o.duration, 1, 86400000);
    if (o.until !== undefined && !['manual', 'pointerenter', 'focus', 'click'].includes(o.until)) invalid();
    if (o.color !== undefined) color(o.color);
    if (o.gradient !== undefined) {
      if (!Array.isArray(o.gradient) || o.gradient.length < 2 || o.gradient.length > 8) invalid();
      for (const c of o.gradient) color(c);
    }
    if (typeof o.glow !== 'boolean') number(o.glow, 0, 48);
    if (o.spotlight !== undefined && typeof o.spotlight !== 'boolean') {
      const s = o.spotlight;
      if (!record(s)) invalid();
      if (s.color !== undefined) color(s.color);
      number(s.opacity, 0, 1); number(s.blur, 0, 12); number(s.padding, 0, 32);
    }
    if (o.lights !== undefined) {
      if (!Array.isArray(o.lights) || o.lights.length > 4) invalid();
      for (const light of o.lights) {
        if (!record(light) || light.blur === undefined ||
            (light.inset !== undefined && typeof light.inset !== 'boolean')) invalid();
        if (light.color !== undefined) color(light.color);
        number(light.blur, 0, 48); number(light.spread, 0, 16); number(light.opacity, 0, 1);
      }
    }
    if (o.additionalLocationIds !== undefined) {
      const ids = o.additionalLocationIds;
      if (!Array.isArray(ids) || ids.length > 5 || new Set(ids).size !== ids.length) invalid();
      for (const id of ids) {
        if (typeof id !== 'string' || !id || id.length > 1024 || id !== id.trim() || /[\u0000-\u001f\u007f]/.test(id)) invalid();
      }
    }
    if (o.shadow !== undefined) {
      const s = o.shadow;
      color(s.color); number(s.x, -32, 32); number(s.y, -32, 32); number(s.blur, 0, 48);
      if (s.x === undefined || s.y === undefined || s.blur === undefined) invalid();
    }
    if (o.magnify !== undefined) {
      if (!['region', 'control', 'lens'].includes(o.magnify.mode) || o.magnify.scale === undefined) invalid();
      number(o.magnify.scale, 1, 2);
    }
    if (o.animation !== undefined && (!Array.isArray(o.animation) || o.animation.length > 16)) invalid();
    let forever = false;
    for (const step of o.animation ?? []) {
      if (!['pulse','shake','bounce','breathe','scale','ripple','custom'].includes(step.type) ||
          (forever && !step.parallel) || (step.parallel !== undefined && typeof step.parallel !== 'boolean')) invalid();
      number(step.duration, 60, 60000); number(step.scale, .8, 1.5);
      if (step.iterations === 'infinite') forever = true;
      else number(step.iterations, 1, 100);
      if (step.easing !== undefined && (typeof step.easing !== 'string' || step.easing.length > 96 ||
          !/^(linear|ease(-in|-out|-in-out)?|cubic-bezier\([\d.,\s-]+\))$/.test(step.easing) ||
          (typeof CSS !== 'undefined' && !CSS.supports('animation-timing-function', step.easing)))) invalid();
      if (step.type !== 'custom') continue;
      if (!Array.isArray(step.frames) || (step.frames?.length ?? 0) < 2 || step.frames!.length > 64) invalid();
      let prev = 0;
      for (const f of step.frames!) {
        number(f.x, -32, 32); number(f.y, -32, 32); number(f.scale, .8, 1.5); number(f.opacity, 0, 1);
        number(f.offset, prev, 1); prev = f.offset ?? prev;
      }
    }
    return o;
  } catch { return invalid(); }
}

function keyframes(step: HighlightStep): Keyframe[] | PropertyIndexedKeyframes {
  switch (step.type) {
    case 'shake': return { translate: ['0', '-4px', '4px', '-2px', '2px', '0'] };
    case 'bounce': return { translate: ['0', '0 -5px', '0', '0 -2px', '0'] };
    case 'breathe': return { opacity: [1, .6, 1] };
    case 'ripple': return { scale: [1, step.scale ?? 1.25], opacity: [.9, 0] };
    case 'custom': return step.frames!.map(f => ({ translate: `${f.x ?? 0}px ${f.y ?? 0}px`,
      scale: String(f.scale ?? 1), opacity: f.opacity ?? 1, ...(f.offset !== undefined && { offset: f.offset }) }));
    default: return { scale: ['1', String(step.scale ?? (step.type === 'pulse' ? 1.05 : 1.12)), '1'] };
  }
}

function animate(layer: HTMLElement, steps: readonly HighlightStep[]) {
  let delay = 0, end = 0;
  const animations: Animation[] = [];
  for (const step of steps) {
    if (!step.parallel) delay = end;
    const duration = step.duration ?? (step.type === 'breathe' ? 1900 : 420);
    const iterations = step.iterations === 'infinite' ? Infinity : step.iterations ?? 1;
    end = Math.max(end, delay + duration * iterations);
    let surface = layer;
    if (step.type === 'ripple') {
      surface = layer.ownerDocument.createElement('div');
      Object.assign(surface.style, { position: 'absolute', inset: '0', border: '2px solid currentColor',
        borderRadius: 'inherit', cornerShape: 'inherit', opacity: '0', pointerEvents: 'none' });
      layer.append(surface);
    }
    const motion = surface.animate?.(keyframes(step), { duration, iterations, delay,
      easing: step.easing ?? 'ease-in-out', composite: step.parallel ? 'add' : 'replace' });
    if (motion) animations.push(motion);
  }
  return animations;
}

// 仅重绘有限的几何图元，不复制文案，不读取表单值、截图或业务资源。
const privateArea = 'form,[contenteditable],[data-df-search="off"],[data-sensitive],[data-private],[aria-live],' +
  '[role="textbox"],[role="log"],[role="status"],[role="alert"],[hidden],[inert]';
function canPreview(node: HTMLElement, g: TargetGeometry) {
  if (!node.matches('button,[role="button"]') || node.closest(privateArea) || g.occluded || !g.inViewport ||
      g.visibleRect.width < g.width || g.visibleRect.height < g.height || Math.max(g.width, g.height) > 128) return false;
  for (let el: HTMLElement | null = node; el; el = composedParent(el)) {
    if (el.matches(privateArea)) return false;
    if (el === node.ownerDocument.body) return true;
  }
  return false;
}

function iconPreview(node: HTMLElement, g: TargetGeometry, mode: 'control' | 'lens', scale: number) {
  const svg = node.firstElementChild;
  const ns = 'http://www.w3.org/2000/svg';
  if (node.childElementCount !== 1 || node.childNodes.length > 8 || !svg || svg.namespaceURI !== ns || svg.localName !== 'svg' ||
      [...node.childNodes].some(n => n.nodeType === 3 && /\S/.test(n.nodeValue ?? '')) ||
      svg.matches(privateArea) || svg.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) === false) return;
  const viewBox = svg.getAttribute('viewBox') ?? '';
  if (!/^0 0 [1-9]\d{0,2} [1-9]\d{0,2}$/.test(viewBox)) return;
  const doc = node.ownerDocument, view = doc.defaultView!;
  const preview = doc.createElementNS(ns, 'svg');
  preview.setAttribute('viewBox', viewBox);
  preview.setAttribute('focusable', 'false');
  let count = 0, budget = 4096;
  function draw(root: Element, depth: number): boolean {
    if (depth > 2 || !root.childElementCount || root.childNodes.length > 48) return false;
    for (const shape of root.children) {
      if (++count > 16 || shape.namespaceURI !== ns || shape.matches(privateArea) || shape.hasAttribute('transform') ||
          shape.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) === false) return false;
      if (shape.localName === 'g') {
        if (!draw(shape, depth + 1)) return false;
        continue;
      }
      if (!shape.matches('path,line,rect,circle,polyline,polygon,ellipse') || shape.childNodes.length) return false;
      const copy = doc.createElementNS(ns, shape.localName);
      for (const attr of ['x','y','x1','x2','y1','y2','cx','cy','r','rx','ry','d','width','height','points']) {
        const value = shape.getAttribute(attr);
        if (!value) continue;
        budget -= value.length;
        if (budget < 0 || !/^[\d., eE+MmLlHhVvCcSsQqTtAaZz-]+$/.test(value)) return false;
        copy.setAttribute(attr, value);
      }
      const style = view.getComputedStyle(shape);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0' ||
          /url\(/i.test(style.stroke + style.fill)) return false;
      copy.setAttribute('stroke', style.stroke === 'none' ? 'none' : 'currentColor');
      copy.setAttribute('fill', style.fill === 'none' ? 'none' : 'currentColor');
      copy.setAttribute('stroke-width', String(Math.min(6, parseFloat(style.strokeWidth) || 1)));
      if (style.strokeLinecap === 'round') copy.setAttribute('stroke-linecap', 'round');
      if (style.strokeLinejoin === 'round') copy.setAttribute('stroke-linejoin', 'round');
      copy.style.pointerEvents = 'none';
      preview.append(copy);
    }
    return true;
  }
  if (!draw(svg, 0)) return;
  const rect = svg.getBoundingClientRect(), size = Math.min(g.width, g.height);
  const icon = Math.min(size, Math.max(rect.width, rect.height) || size) * scale;
  const lens = mode === 'lens';
  const w = Math.max(icon, lens ? size : g.width), h = Math.max(icon, lens ? size : g.height);
  Object.assign(preview.style, { position: 'absolute', left: '50%', top: '50%', translate: '-50% -50%',
    width: `${w}px`, height: `${h}px`, padding: `${(h - icon) / 2}px ${(w - icon) / 2}px`, boxSizing: 'border-box',
    pointerEvents: 'none', borderRadius: lens ? '50%' : 'inherit', cornerShape: lens ? 'round' : 'inherit',
    color: 'var(--foreground, CanvasText)', backgroundColor: 'var(--background, Canvas)',
    boxShadow: lens ? '0 0 0 1px var(--ring, Highlight), 0 3px 12px var(--overlay)' : 'none' });
  return preview;
}

export function drawHighlight(node: HTMLElement, parent: HTMLElement, options: HighlightOptions, reduced: boolean,
  effect: string) {
  const doc = node.ownerDocument;
  const layer = doc.createElement('div');
  layer.dataset.deviceforgeReveal = effect;
  layer.setAttribute('aria-hidden', 'true');
  layer.inert = true;
  const color = options.color ?? 'var(--ring, Highlight)';
  const width = options.borderWidth ?? 4;
  const gap = (options.padding ?? 3) - (options.inset ?? 0) + width;
  const glow = options.glow === true ? 10 : options.glow || 0;
  const shadow = options.shadow;
  const radius = options.radius === undefined ? doc.defaultView?.getComputedStyle(node).borderRadius || '6px' : `${options.radius}px`;
  const halo = (options.lights ?? []).map(light => {
    const tint = light.color ?? 'currentColor';
    const paint = light.opacity === undefined ? tint : `color-mix(in srgb, ${tint} ${light.opacity * 100}%, transparent)`;
    return `${light.inset ? 'inset ' : ''}0 0 ${light.blur}px ${light.spread ?? 0}px ${paint}`;
  });
  if (glow) halo.push(`0 0 ${glow}px currentColor`);
  if (shadow) halo.push(`${shadow.x}px ${shadow.y}px ${shadow.blur}px ${shadow.color}`);
  Object.assign(layer.style, { position: 'fixed', boxSizing: 'border-box', pointerEvents: 'none', zIndex: '2147483646',
    color, border: `${width}px solid currentColor`, borderRadius: radius, cornerShape: radius.includes('%') ? 'round' : 'squircle',
    boxShadow: halo.join(', ') || 'none', outline: '1px solid var(--background, Canvas)', opacity: String(options.opacity ?? 1) });
  if (options.gradient) {
    const border = doc.createElement('div');
    Object.assign(border.style, { position: 'absolute', inset: `-${width}px`, padding: `${width}px`, borderRadius: 'inherit',
      cornerShape: 'inherit', pointerEvents: 'none', backgroundImage: `linear-gradient(120deg,${options.gradient.join(',')})`,
      mask: 'linear-gradient(black 0 0) content-box, linear-gradient(black 0 0)', maskComposite: 'exclude' });
    layer.style.borderColor = 'transparent';
    layer.append(border);
  }
  const m = options.magnify;
  let preview: SVGSVGElement | undefined, previewKey = '';
  const observer = m && m.mode !== 'region' ? new doc.defaultView!.MutationObserver((_records, watch) => {
    watch.disconnect();
    preview?.remove(); preview = undefined; previewKey = '';
  }) : undefined;
  // 验证通过后才接入页面，避免 WAAPI 拒绝参数时留下孤立的遮罩。
  const animations = reduced ? [] : animate(layer, options.animation ?? []);
  parent.append(layer);
  let previous = '';
  return { layer, reduced, parent,
    position(g: TargetGeometry) {
      const r = g.visibleRect;
      const zoom = parent.currentCSSZoom || 1;
      if (m && m.mode !== 'region') {
        const next = canPreview(node, g) ? `${g.width}/${g.height}/${zoom}` : '';
        if (previewKey !== next) {
          previewKey = next;
          observer?.disconnect();
          preview?.remove();
          if (next) observer?.observe(node, { subtree: true, childList: true, attributes: true, characterData: true });
          preview = next ? iconPreview(node, g, m.mode, m.scale) : undefined;
          if (preview) layer.append(preview);
        }
      }
      const scale = m && !preview ? m.scale : 1;
      const dx = Math.max(width - r.width / 2, gap + Math.min(32, r.width * (scale - 1) / 2));
      const dy = Math.max(width - r.height / 2, gap + Math.min(32, r.height * (scale - 1) / 2));
      const baseRadius = parseFloat(radius) || 0;
      const curved = radius.includes('%') ? Math.min(r.width, r.height) * baseRadius / 100 : baseRadius;
      // 滚动容器裁剪产生的是直切边，不应在切边处重新挖入目标。
      const hole = { ...r, radius: r.width < g.width || r.height < g.height ? 0 : Math.min(curved, r.width / 2, r.height / 2) };
      const key = `${r.x}/${r.y}/${r.width}/${r.height}/${zoom}/${scale}`;
      if (key === previous) return hole;
      previous = key;
      layer.style.setProperty('corner-shape', radius.includes('%') || curved >= Math.min(r.width, r.height) / 2 ? 'round' : 'squircle');
      Object.assign(layer.style, { zoom: String(1 / zoom), left: `${r.x - dx}px`, top: `${r.y - dy}px`,
        width: `${Math.max(2 * width, r.width + 2 * dx)}px`, height: `${Math.max(2 * width, r.height + 2 * dy)}px` });
      return hole;
    },
    fade() {
      const from = doc.defaultView!.getComputedStyle(layer).opacity;
      for (const a of animations) a.cancel();
      layer.style.opacity = '0';
      const fade = layer.animate?.({ opacity: [from, '0'] }, { duration: 160, easing: 'ease-out' });
      if (fade) animations.push(fade);
    },
    remove() { observer?.disconnect(); for (const a of animations) a.cancel(); layer.remove(); },
  };
}
