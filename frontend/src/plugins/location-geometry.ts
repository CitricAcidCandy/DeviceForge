import type { TargetGeometry } from '../plugin-sdk/index.ts';
import { composedParent } from './control-shadow.ts';

export function locationViewport(doc: Document) {
  const view = doc.defaultView, vp = view?.visualViewport;
  return { x: vp?.offsetLeft ?? 0, y: vp?.offsetTop ?? 0,
    width: vp?.width ?? (doc.documentElement.clientWidth || view?.innerWidth || 0),
    height: vp?.height ?? (doc.documentElement.clientHeight || view?.innerHeight || 0) };
}

export function mountedTarget(node: HTMLElement | undefined, doc: Document): node is HTMLElement {
  if (!node?.isConnected || node.ownerDocument !== doc ||
      node.checkVisibility?.({ visibilityProperty: true }) === false) return false;
  for (let el: HTMLElement | null = node; el; el = composedParent(el)) {
    if (el.matches('[hidden],[aria-hidden="true"],dialog:not([open])')) return false;
  }
  return true;
}

// 只返回新建的纯数值快照；命中节点、滚动祖先、原始事件均留在宿主。
export function measureTarget(node: HTMLElement) {
  const doc = node.ownerDocument, view = doc.defaultView!;
  const r = node.getBoundingClientRect();
  const vp = view.visualViewport;
  const viewport = locationViewport(doc);
  let x = Math.max(r.left, viewport.x), y = Math.max(r.top, viewport.y);
  let right = Math.min(r.right, viewport.x + viewport.width);
  let bottom = Math.min(r.bottom, viewport.y + viewport.height);
  let parent: HTMLElement | undefined;
  let scroll = `${view.scrollX}/${view.scrollY}`;
  for (let el: HTMLElement | null = node; el; el = composedParent(el)) {
    if (el !== node) {
      const style = view.getComputedStyle(el);
      if (style.overflowX && (style.overflowX !== 'visible' || style.overflowY !== 'visible')) {
        scroll += `/${el.scrollLeft}/${el.scrollTop}`;
        const bounds = el.getBoundingClientRect();
        const sx = el.offsetWidth ? bounds.width / el.offsetWidth : 1;
        const sy = el.offsetHeight ? bounds.height / el.offsetHeight : 1;
        const left = bounds.left + el.clientLeft * sx, top = bounds.top + el.clientTop * sy;
        if (style.overflowX !== 'visible') { x = Math.max(x, left); right = Math.min(right, left + el.clientWidth * sx); }
        if (style.overflowY !== 'visible') { y = Math.max(y, top); bottom = Math.min(bottom, top + el.clientHeight * sy); }
      }
    }
    if (el.matches('dialog[open]') || el === doc.fullscreenElement ||
        (el.hasAttribute('popover') && el.matches(':popover-open'))) { parent = el; break; }
  }
  const width = Math.max(0, right - x), height = Math.max(0, bottom - y);
  const inViewport = width > 0 && height > 0;
  const cx = x + width / 2, cy = y + height / 2;
  let hit = inViewport ? doc.elementFromPoint?.(cx, cy) : null;
  while (hit?.shadowRoot?.elementFromPoint) {
    const nested = hit.shadowRoot.elementFromPoint(cx, cy);
    if (!nested || nested === hit) break;
    hit = nested;
  }
  let occluded = !!hit;
  for (let el: Element | null = hit; el; el = composedParent(el)) if (el === node) { occluded = false; break; }
  const geometry: TargetGeometry = Object.freeze({ x: r.left, y: r.top, width: r.width, height: r.height,
    visibleRect: Object.freeze({ x, y, width, height }), mounted: true, inViewport, occluded,
    window: 'current', coordinateSpace: 'viewport-css-px', scale: vp?.scale ?? 1, devicePixelRatio: view.devicePixelRatio });
  // 仅宿主内部保留同树的遮挡元素。部分装饰伪元素会越出容器，挡住下方输入框。
  const blocker = occluded && hit?.getRootNode() === node.getRootNode() ? hit : null;
  return { geometry, parent: parent ?? doc.body, scroll, blocker };
}
