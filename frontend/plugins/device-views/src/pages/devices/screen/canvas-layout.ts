import { useLayoutEffect, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';

const gap = 8;
const buttonStep = 36 + 4;
const minPanel = 224;
const maxPanel = 336;
const minMedia = 256;
const bottomControls = ':scope > [data-studio-dock], :scope > .media-keyboard-hint, :scope > [data-canvas-bottom]';
type Layout = { slots: number; panelStyle: CSSProperties };
const hidden: CSSProperties = { display: 'none' };

// 从整行宽度中扣除原生控件。已渲染的插件按钮（包括更多）不能反过来减少容量。
function toolbarSlots(toolbar: HTMLElement, row: HTMLElement, status: HTMLElement | null, count: number) {
  const extra = Array.from(toolbar.querySelectorAll<HTMLElement>(':scope > [data-canvas-tool-id]'))
    .reduce((sum, button) => sum + button.getBoundingClientRect().width - 36, 0);
  const native = toolbar.getBoundingClientRect().width - count * buttonStep - extra;
  const available = row.getBoundingClientRect().width - native - gap;
  const label = status?.querySelector<HTMLElement>('.truncate');
  const clipped = label ? Math.max(0, label.scrollWidth - label.clientWidth) : 0;
  const occupied = (status?.getBoundingClientRect().width ?? 0) + clipped;
  // 窄屏允许左侧状态文字截断，至少保留状态点与展开箭头。
  const minimum = available >= 64 + buttonStep ? 1 : 0;
  return Math.max(minimum, Math.floor((available - occupied) / buttonStep));
}

function reset(stage: HTMLElement) {
  stage.style.removeProperty('--canvas-top');
  stage.style.removeProperty('--canvas-right');
  stage.style.removeProperty('--canvas-fit-overflow');
}

export function useCanvasLayout(stage: RefObject<HTMLDivElement | null>, open: boolean): Layout {
  const [layout, setLayout] = useState<Layout>({ slots: 0, panelStyle: hidden });
  useLayoutEffect(() => {
    const root = stage.current;
    const toolbar = root?.querySelector<HTMLElement>('[data-canvas-toolbar]');
    const row = toolbar?.parentElement?.parentElement;
    const area = root?.querySelector<HTMLElement>(':scope > .media-canvas-area');
    const frame = area?.querySelector<HTMLElement>(':scope > .media-frame');
    if (!root || !toolbar || !row || !area || !frame) return;

    function publish(slots: number, panelStyle: CSSProperties) {
      setLayout(previous => previous.slots === slots && previous.panelStyle.top === panelStyle.top &&
        previous.panelStyle.width === panelStyle.width && previous.panelStyle.height === panelStyle.height
        ? previous : { slots, panelStyle });
    }

    let disposed = false;
    const measure = () => {
      if (disposed || stage.current !== root) return;
      const bounds = root.getBoundingClientRect();
      if (!bounds.width || !bounds.height) {
        reset(root);
        return publish(0, hidden);
      }
      const count = toolbar.querySelectorAll(':scope > [data-canvas-button]').length;
      const status = row.firstElementChild?.firstElementChild as HTMLElement | null;
      const slots = toolbarSlots(toolbar, row, status, count);
      if (!count && !open) {
        reset(root);
        return publish(slots, hidden);
      }
      // 只读未分区时的自然尺寸，否则调整窗口后可能在留白和分区两种布局间振荡。
      // 同一轮布局内还原滚动位置，避免缩放后的画面被临时放大的视口滚回原点。
      const { scrollLeft, scrollTop } = area;
      reset(root);
      const viewport = area.getBoundingClientRect();
      const tools = toolbar.getBoundingClientRect();
      const phone = frame.getBoundingClientRect();
      const apps = area.querySelector(':scope > .studio-recents')?.getBoundingClientRect();
      const rightEdge = Math.max(phone.right, apps?.right ?? viewport.left);
      const top = Math.ceil(tools.bottom + gap - bounds.top);
      let mediaTop = count && tools.left < rightEdge + gap && tools.bottom + gap > phone.top
        ? bounds.top + top : viewport.top;
      let reserveRight = 0;
      let panelStyle = hidden;
      if (open) {
        const bottom = Math.min(viewport.bottom, ...Array.from(root.querySelectorAll(bottomControls), node => {
          const box = node.getBoundingClientRect();
          return box.height ? box.top : viewport.bottom;
        }));
        const height = Math.floor(bottom - bounds.top - top - gap);
        const free = Math.floor(bounds.right - rightEdge - 2 * gap);
        const sidebar = Math.floor(viewport.width - minMedia - gap);
        const blank = free >= minPanel && area.scrollWidth <= area.clientWidth;
        const split = !blank && sidebar < minPanel;
        const width = split ? Math.floor(bounds.width - 2 * gap) : Math.min(maxPanel, blank ? free : sidebar);
        const panelHeight = split ? Math.min(240, Math.floor(height * 0.4)) : height;
        if (width > 0 && panelHeight > 0) {
          if (split) mediaTop = bounds.top + top + panelHeight + gap;
          else if (!blank) reserveRight = Math.ceil(viewport.right - bounds.right + width + 2 * gap);
          panelStyle = { position: 'absolute', boxSizing: 'border-box', top, right: gap, width, height: panelHeight };
        }
      }
      if (mediaTop > viewport.top) root.style.setProperty('--canvas-top', Math.ceil(mediaTop - viewport.top) + 'px');
      if (reserveRight > 0) root.style.setProperty('--canvas-right', reserveRight + 'px');
      if (reserveRight > 0 || mediaTop > viewport.top) root.style.setProperty('--canvas-fit-overflow', 'clip');
      if (scrollLeft) area.scrollLeft = scrollLeft;
      if (scrollTop) area.scrollTop = scrollTop;
      publish(slots, panelStyle);
    };

    const sizes = new ResizeObserver(measure);
    const observe = () => {
      sizes.disconnect();
      for (const element of [root, row, row.firstElementChild?.firstElementChild, toolbar, area, frame,
        area.querySelector(':scope > .studio-recents'), ...root.querySelectorAll(bottomControls)]) {
        if (element) sizes.observe(element);
      }
      measure();
    };
    const children = new MutationObserver(observe);
    for (const element of [root, area, toolbar, row.firstElementChild]) {
      if (element) children.observe(element, { childList: true });
    }
    children.observe(frame, { attributes: true, attributeFilter: ['data-orientation', 'style'] });
    const doc = root.ownerDocument;
    doc.addEventListener('fullscreenchange', measure);
    doc.defaultView?.addEventListener('resize', measure);
    observe();
    return () => {
      disposed = true;
      children.disconnect();
      sizes.disconnect();
      doc.removeEventListener('fullscreenchange', measure);
      doc.defaultView?.removeEventListener('resize', measure);
      reset(root);
    };
  }, [stage, open]);
  return layout;
}
