import { createUiCollector, sensitiveKey } from '../../plugins/debugger/index.ts';
import type { UiNode } from '../../plugins/debugger/index.ts';
import { isManagedPortalRoot, resolveOwnedPortalRoot } from '../portal-ownership.ts';
import type { LocalDebuggerOptions, ResolvedTarget } from './types.ts';

type Root = { id: string; element: Element };
const mounts = '[data-deviceforge-plugin][data-deviceforge-panel], [data-deviceforge-plugin][data-deviceforge-extension]';
const dialogs = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';

// 只用宿主挂载边界、焦点和布局做路由。不能从已加载、ready 或目录顺序推断当前页。
function visible(element: Element) {
  const win = element.ownerDocument.defaultView;
  if (!win || !element.isConnected || element.closest('[hidden],[inert],[aria-hidden="true"],[data-deviceforge-debugger-internal]')) return false;
  const rect = element.getBoundingClientRect();
  let left = Math.max(0, rect.left), right = Math.min(win.innerWidth, rect.right);
  let top = Math.max(0, rect.top), bottom = Math.min(win.innerHeight, rect.bottom);
  for (let parent: Element | null = element; parent; parent = parent.parentElement) {
    const style = win.getComputedStyle(parent);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' ||
        style.contentVisibility === 'hidden' || style.opacity === '0') return false;
    if (parent !== element) {
      const clipX = /hidden|clip|scroll|auto/.test(style.overflowX || style.overflow);
      const clipY = /hidden|clip|scroll|auto/.test(style.overflowY || style.overflow);
      if (clipX || clipY) {
        const outer = parent.getBoundingClientRect();
        if (clipX) { left = Math.max(left, outer.left); right = Math.min(right, outer.right); }
        if (clipY) { top = Math.max(top, outer.top); bottom = Math.min(bottom, outer.bottom); }
      }
    }
    if (!(right > left && bottom > top)) return false;
  }
  return true;
}

function anchorOf(element: Element): Element | undefined {
  let anchor = element;
  while (isManagedPortalRoot(anchor)) {
    const source = resolveOwnedPortalRoot(anchor);
    if (!source) return;
    anchor = source.anchor;
  }
  return anchor;
}

function visibleMounts(options: LocalDebuggerOptions, idFor: (element: Element) => string) {
  const directory = new Map(options.manager().diagnosticSnapshot().map(item => [item.id, String(item.generation)]));
  const focus = options.document.activeElement?.closest(mounts);
  const found = new Map<Element, ResolvedTarget & { root_id: string; rank: number }>();
  for (const element of options.document.querySelectorAll(mounts)) {
    const plugin_id = element.getAttribute('data-deviceforge-plugin');
    const generation = element.getAttribute('data-deviceforge-generation');
    if (!plugin_id || !generation || directory.get(plugin_id) !== generation || !visible(element)) continue;
    const anchor = anchorOf(element);
    if (!anchor || anchor.closest('[data-deviceforge-debugger-internal]')) continue;
    // 同一页的工具栏、侧栏和任务区也可能是 workspace 实例，不用面积或业务 ID 猜测主视图。
    const inDialog = !!element.closest(dialogs);
    const rank = inDialog && focus === element ? 7 : inDialog ? 6 : focus === element ? 5 :
      anchor.closest('[data-workspace-canvas]') ? 4 : anchor.closest('main, [role="main"]') ? 3 :
      anchor.hasAttribute('data-deviceforge-workspace-instance') ? 2 : 1;
    if ((found.get(anchor)?.rank ?? 0) < rank)
      found.set(anchor, { plugin_id, generation, root_id: idFor(anchor), rank });
  }
  return found;
}

// 由采集器在确认所属边界后调用。只补充静态段落自身的文本，不展开容器、表单或可编辑区。
function staticMessage(element: Element) {
  if (!element.matches('p:not([role]), strong:not([role])') || element.childElementCount ||
      element.closest('form,button,a,pre,code,[contenteditable],[data-deviceforge-opaque],[role="textbox"],[role="alert"],[role="status"],.font-mono')) return;
  const name = element.firstChild?.nodeValue?.trim();
  if (!name || name.length > 160 || sensitiveKey.test(name)) return;
  return { role: 'paragraph', name };
}

function compact(node: UiNode) {
  const { intersection, rect, viewport } = node.layout;
  const outside = intersection ? !intersection.width || !intersection.height :
    rect && viewport && (rect.right <= viewport.left || rect.left >= viewport.right ||
      rect.bottom <= viewport.top || rect.top >= viewport.bottom);
  return { role: node.role, name: node.name, visible: outside ? 'no' : node.visible, disabled: node.disabled };
}

export function currentView(options: LocalDebuggerOptions, target: ResolvedTarget, roots: readonly Root[],
  idFor: (element: Element) => string, rootId?: string) {
  const shell = target.plugin_id === 'deviceforge_shell';
  const anchors = visibleMounts(options, idFor);
  const candidates = shell ? [...anchors.values()].filter(item => item.plugin_id !== target.plugin_id) : [];
  const matching = roots.filter(root => anchors.has(root.element) && (!rootId || root.id === rootId));
  const rank = Math.max(...matching.map(root => anchors.get(root.element)?.rank ?? 0));
  const best = matching.filter(root => anchors.get(root.element)?.rank === rank);
  if (best.length > 1) return { status: 'root_required', roots: best.map(root => ({ root_id: root.id })) };
  const main = best[0];
  // 模态弹窗可能令整个外壳 aria-hidden。不能为补齐工作台而读取隐藏背景。
  if (!main && (!shell || rootId)) return { status: 'not_instantiated' };
  const selected = main ? roots.filter(root => anchorOf(root.element) === main.element && visible(root.element)) : [];
  // 新建短期只读采集器，不复用或挤掉用户会话的历史。弹层先行，避免长页面挤掉对话框。
  selected.sort((a, b) => Number(a === main) - Number(b === main));
  const nodes = [];
  let truncated = false;
  for (const root of selected) {
    if (nodes.length >= 500) { truncated = true; break; }
    const collector = createUiCollector(root.element, {
      owner: { pluginId: target.plugin_id, generation: Number(target.generation) },
      semantic: staticMessage,
    });
    try {
      const snapshot = collector.snapshot();
      truncated ||= snapshot.coverage.truncation.length > 0;
      for (const node of snapshot.nodes) {
        if (!node.name && !['dialog', 'alertdialog'].includes(node.role)) continue;
        if (nodes.length >= 500) { truncated = true; break; }
        nodes.push({ id: String(nodes.length + 1), ...compact(node) });
      }
    } finally { collector.dispose(); }
  }
  return { status: 'ok', root_id: main?.id ?? null, candidates,
    tree: { nodes, coverage: { truncation: truncated ? ['nodes'] : [] } } };
}
