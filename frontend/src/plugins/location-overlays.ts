import type { HighlightOptions, LocationOverlayHandle, LocationOverlayOptions, TargetGeometry } from '../plugin-sdk/index.ts';
import { locationViewport } from './location-geometry.ts';

type Side = NonNullable<LocationOverlayOptions['side']>;
type Rect = TargetGeometry['visibleRect'];

// 首层覆盖视口，先合并其余孔再减一次；交叠区域不会像 xor/evenodd 那样重新变暗。
// 遮罩只使用宿主生成的 alpha 渐变，不捕获像素，也不在被指引的元素上设置 filter。
export function createSpotlight(parent: HTMLElement, options: HighlightOptions) {
  const doc = parent.ownerDocument, css = doc.defaultView?.CSS;
  if (!options.spotlight || (css && !css.supports('mask-composite', 'subtract'))) return;
  const config = options.spotlight === true ? {} : options.spotlight;
  const pad = config.padding ?? options.padding ?? 3;
  const color = config.color ?? 'var(--overlay, color-mix(in srgb, var(--foreground, CanvasText) 27%, transparent))';
  const shade = doc.createElement('div');
  shade.dataset.deviceforgeSpotlight = '';
  shade.inert = true;
  shade.setAttribute('aria-hidden', 'true');
  Object.assign(shade.style, { position: 'fixed', pointerEvents: 'none', zIndex: '2147483645',
    margin: '0', border: '0', padding: '0', maskRepeat: 'no-repeat',
    backgroundColor: config.opacity === undefined ? color : `color-mix(in srgb, ${color} ${config.opacity * 100}%, transparent)`,
    backdropFilter: config.blur ? `blur(${config.blur}px)` : 'none' });
  let previous = '', fade: Animation | undefined;
  return {
    position(holes: readonly (Rect & { radius: number })[]) {
      const vp = locationViewport(doc), zoom = parent.currentCSSZoom || 1;
      const key = `${vp.x}/${vp.y}/${vp.width}/${vp.height}/${zoom}/` +
        holes.map(r => `${r.x}/${r.y}/${r.width}/${r.height}/${r.radius}`).join(';');
      if (previous === key) return;
      previous = key;
      if (!holes.length || !vp.width || !vp.height) { shade.remove(); return; }
      const solid = 'linear-gradient(black 0 0)';
      const circle = 'radial-gradient(closest-side, black calc(100% - 0.5px), transparent 100%)';
      const images = [solid], sizes = ['100% 100%'], positions = ['0px 0px'];
      function tile(image: string, x: number, y: number, w: number, h: number) {
        if (w <= 0 || h <= 0) return;
        images.push(image); sizes.push(`${w}px ${h}px`); positions.push(`${x}px ${y}px`);
      }
      for (const hole of holes) {
        const x = hole.x - vp.x - pad, y = hole.y - vp.y - pad;
        const w = hole.width + 2 * pad, h = hole.height + 2 * pad;
        const r = Math.min(hole.radius + pad, w / 2, h / 2);
        if (r < 1) { tile(solid, x, y, w, h); continue; }
        tile(solid, x + r, y, w - 2 * r, h);
        tile(solid, x, y + r, w, h - 2 * r);
        for (const left of new Set([x, x + w - 2 * r])) {
          for (const top of new Set([y, y + h - 2 * r])) tile(circle, left, top, 2 * r, 2 * r);
        }
      }
      Object.assign(shade.style, { zoom: String(1 / zoom), left: `${vp.x}px`, top: `${vp.y}px`,
        width: `${vp.width}px`, height: `${vp.height}px`, maskImage: images.join(','),
        maskSize: sizes.join(','), maskPosition: positions.join(','), maskComposite: 'subtract' + ',add'.repeat(images.length - 1) });
      if (!shade.isConnected && shade.style.maskImage && shade.style.maskComposite) parent.append(shade);
    },
    fade() {
      shade.style.opacity = '0';
      fade = shade.animate?.({ opacity: [1, 0] }, { duration: 160, easing: 'ease-out' });
    },
    remove() { fade?.cancel(); shade.remove(); },
  };
}

const maxLayers = 8;
const gap = 8;
const alternatives = {
  top: ['bottom', 'right', 'left'], bottom: ['top', 'right', 'left'],
  left: ['right', 'bottom', 'top'], right: ['left', 'bottom', 'top'],
  center: [], viewport: [],
} satisfies Record<Side, Side[]>;

function failure(code: 'invalid_options' | 'session_disposed' | 'limit_exceeded') {
  return Object.assign(new Error(code), { code });
}

function options(input: LocationOverlayOptions) {
  // 只读一次，不能在每帧定位时重新访问插件对象或执行它的 getter。
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw failure('invalid_options');
    const { side = 'bottom', width, height, level = 0, offset = { x: 0, y: 0 },
      avoid = true, interactive = false, mount } = input;
    const { x, y } = offset;
    if (typeof side !== 'string' || !Object.hasOwn(alternatives, side) ||
        [width, height].some(n => n !== undefined && (!Number.isFinite(n) || n <= 0)) ||
        typeof offset !== 'object' || Array.isArray(offset) || !Number.isFinite(x) || !Number.isFinite(y) ||
        !Number.isSafeInteger(level) || typeof avoid !== 'boolean' || typeof interactive !== 'boolean' ||
        typeof mount !== 'function') throw failure('invalid_options');
    return { side, width, height, level, x, y, avoid, interactive, mount };
  } catch { throw failure('invalid_options'); }
}

type Layout = Omit<ReturnType<typeof options>, 'mount'>;
type Layer = { box: HTMLElement; layout: Layout; close: () => void };

function overlap(a: Rect, b: Rect) {
  return Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
}

function position(layout: Layout, anchor: Rect, viewport: Rect, width: number, height: number, occupied: Rect[]) {
  const centerX = anchor.x + (anchor.width - width) / 2;
  const centerY = anchor.y + (anchor.height - height) / 2;
  let best: Rect | undefined;
  let score = Infinity;
  // center 和 viewport 是显式锚点，不因避让而改变含义。
  for (const side of [layout.side, ...alternatives[layout.side]]) {
    let x = centerX, y = centerY;
    switch (side) {
      case 'top': y = anchor.y - height - gap; break;
      case 'bottom': y = anchor.y + anchor.height + gap; break;
      case 'left': x = anchor.x - width - gap; break;
      case 'right': x = anchor.x + anchor.width + gap; break;
      case 'viewport': x = viewport.x; y = viewport.y; break;
    }
    x += layout.x; y += layout.y;
    const rect = { width, height, x: Math.max(viewport.x, Math.min(x, viewport.x + viewport.width - width)),
      y: Math.max(viewport.y, Math.min(y, viewport.y + viewport.height - height)) };
    if (!layout.avoid || side === 'viewport' || side === 'center') return rect;
    const penalty = overlap(rect, anchor) + occupied.reduce((sum, other) => sum + overlap(rect, other), 0);
    if (!penalty && rect.x === x && rect.y === y) return rect;
    if (penalty < score) { best = rect; score = penalty; }
  }
  return best!;
}

function createSurface(doc: Document) {
  const host = doc.createElement('div');
  host.dataset.deviceforgeLocationOverlay = '';
  host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;display:none';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = doc.createElement('style');
  style.textContent = 'div::backdrop{background:transparent;pointer-events:none}';
  const stage = doc.createElement('div');
  stage.style.cssText = 'position:fixed;inset:auto;margin:0;border:0;padding:0;' +
    'overflow:clip;pointer-events:none;background:transparent;color:inherit;font:inherit;color-scheme:inherit';
  shadow.append(style, stage);
  doc.body.append(host);
  return { host, stage, viewportKey: '' };
}

function cleanup(fn: () => void) {
  try { void Promise.resolve(fn()).catch(() => {}); } catch { /* 单层清理失败不影响其它层 */ }
}

export function createLocationOverlays(doc: Document) {
  let disposed = false;
  let surface: ReturnType<typeof createSurface> | undefined;
  const layers = new Set<Layer>();

  function hide(): void {
    if (!surface) return;
    const { host, stage } = surface;
    if (host.style.display !== 'none') host.style.display = 'none';
    if (stage.hasAttribute('popover')) stage.removeAttribute('popover');
  }

  async function open(input: LocationOverlayOptions): Promise<LocationOverlayHandle> {
    if (disposed) throw failure('session_disposed');
    const { mount, ...layout } = options(input);
    if (disposed || !doc.body) throw failure('session_disposed');
    if (layers.size >= maxLayers) throw failure('limit_exceeded');
    surface ??= createSurface(doc);
    const box = doc.createElement('div');
    box.style.cssText = 'position:absolute;display:none;contain:layout paint style;overflow:clip;' +
      'max-width:100%;max-height:100%;box-sizing:border-box;pointer-events:none';
    box.style.width = layout.width === undefined ? 'max-content' : `${layout.width}px`;
    box.style.height = layout.height === undefined ? 'max-content' : `${layout.height}px`;
    box.toggleAttribute('inert', !layout.interactive);
    // 插件样式（含 :host）不能改动定位、裁剪和 inert 所在的外框。
    const boundary = doc.createElement('div');
    const root = doc.createElement('div');
    boundary.style.cssText = root.style.cssText = 'width:100%;height:100%;box-sizing:border-box';
    if (layout.interactive) root.style.pointerEvents = 'auto';
    boundary.attachShadow({ mode: 'closed' }).append(root);
    box.append(boundary);
    surface.stage.append(box);

    const controller = new (doc.defaultView?.AbortController ?? AbortController)();
    const { signal } = controller;
    return new Promise<LocationOverlayHandle>((resolve, reject) => {
      let release: (() => void) | undefined;
      const handle = { signal, close };
      const layer = { box, layout, close };
      layers.add(layer);
      function close() {
        if (!layers.delete(layer)) return;
        box.remove();
        if (!layers.size) { surface?.host.remove(); surface = undefined; }
        controller.abort();
        if (release) cleanup(release);
        // 不等待可能永不完成的 mount；迟到的清理函数由下面的回调回收。
        if (disposed) reject(failure('session_disposed'));
        else resolve(handle);
      }
      function failed() { reject(failure('invalid_options')); close(); }
      try {
        Promise.resolve(mount(root, signal, close)).then(result => {
          if (result !== undefined && typeof result !== 'function') return failed();
          if (result && signal.aborted) cleanup(result);
          else if (result) release = result;
          resolve(handle);
        }, failed);
      } catch { failed(); }
    });
  }

  function place(geometry: TargetGeometry, parent: HTMLElement): void {
    if (!surface || disposed) return;
    const { host, stage } = surface;
    const viewport = locationViewport(doc);
    const anchor = geometry.visibleRect;
    // 跨闭合 Shadow 的命中会重定向到 host。自身遮挡若触发隐藏，下一帧又会命中目标而闪烁。
    const visible = geometry.inViewport && anchor.width > 0 && anchor.height > 0 &&
      (!geometry.occluded || doc.elementFromPoint?.(anchor.x + anchor.width / 2, anchor.y + anchor.height / 2) === host) &&
      [anchor.x, anchor.y, anchor.width, anchor.height].every(Number.isFinite) && overlap(anchor, viewport) > 0;
    if (!viewport.width || !viewport.height || parent.ownerDocument !== doc || !parent.isConnected ||
        (parent !== doc.body && !parent.matches('dialog[open]') && parent !== doc.fullscreenElement &&
          !(parent.hasAttribute('popover') && typeof parent.showPopover === 'function' && parent.matches(':popover-open')))) return hide();

    const shown: Layer[] = [];
    for (const layer of layers) {
      const show = visible || layer.layout.side === 'viewport';
      const display = show ? 'block' : 'none';
      if (layer.box.style.display !== display) layer.box.style.display = display;
      if (show) shown.push(layer);
    }
    if (!shown.length) return hide();
    if (host.style.display !== 'block') host.style.display = 'block';
    // parent 只作为顶层提示，不挂到业务树，也不绕过原生模态框对外部输入的限制。
    if (parent !== doc.body && typeof stage.showPopover === 'function') {
      if (!stage.matches(':popover-open')) {
        stage.setAttribute('popover', 'manual');
        try { stage.showPopover(); } catch { return hide(); }
      }
    } else if (stage.hasAttribute('popover')) stage.removeAttribute('popover');

    // 缩放后的可视视口可能只占布局视口的一部分。实际裁剪框也要同步缩小。
    const zoom = doc.body.currentCSSZoom || 1;
    const key = `${viewport.x}/${viewport.y}/${viewport.width}/${viewport.height}/${zoom}`;
    if (surface.viewportKey !== key) {
      surface.viewportKey = key;
      Object.assign(stage.style, { zoom: String(1 / zoom), left: `${viewport.x}px`, top: `${viewport.y}px`,
        width: `${viewport.width}px`, height: `${viewport.height}px` });
    }

    // 高层优先占位，同级后开居上。集中读取自适应尺寸，再写入坐标。
    const ordered = shown.reverse().sort((a, b) => b.layout.level - a.layout.level);
    const sizes = ordered.map(({ box, layout }) => ({
      width: Math.min(viewport.width, layout.width ?? box.offsetWidth),
      height: Math.min(viewport.height, layout.height ?? box.offsetHeight),
    }));
    const occupied: Rect[] = [];
    ordered.forEach(({ box, layout }, i) => {
      const { width, height } = sizes[i]!;
      const rect = position(layout, anchor, viewport, width, height, occupied);
      occupied.push(rect);
      const z = String(ordered.length - i), left = `${rect.x - viewport.x}px`, top = `${rect.y - viewport.y}px`;
      if (box.style.zIndex !== z) box.style.zIndex = z;
      if (box.style.left !== left) box.style.left = left;
      if (box.style.top !== top) box.style.top = top;
    });
  }

  function dispose(): void {
    disposed = true;
    for (const layer of layers) layer.close();
  }
  return { open, place, hide, dispose };
}
