import { containerPresenter, hasContainerPresenters } from '../components/ContainerPresentation/index.ts';
import { composedParent, type IndexedControl } from './function-index.ts';
import { containsOpenNode, foreignRoot } from './control-shadow.ts';
import { virtualPlan } from './control-virtual.ts';

type Step = {
  element: HTMLElement;
  kind: string;
  run(signal: AbortSignal, allowed?: () => boolean): boolean | void | Promise<boolean | void>;
};
export type PresentationPlan = 'manual_required' | 'disabled' | Step;

function popoverOpen(element: HTMLElement) {
  try { return element.matches(':popover-open'); } catch { return false; }
}

function panelState(panel: NonNullable<ReturnType<typeof containerPresenter>>) {
  try { return panel.isOpen(); } catch { return undefined; }
}

// Read-only indication, never presentation or activation. The caller checks
// uniqueness, ownership generation and permissions before using this exception.
export function canIndicateDisabled(node: HTMLElement, root: HTMLElement): boolean {
  const win = node.ownerDocument.defaultView;
  if (!win || !(node instanceof win.HTMLButtonElement) || !node.disabled ||
      !node.isConnected || !containsOpenNode(root, node)) return false;
  let reached = false;
  for (let el: HTMLElement | null = node; el; el = composedParent(el)) {
    if (el === root) reached = true;
    if ((!reached && foreignRoot(el)) || (el !== node && el.matches('[disabled],:disabled')) ||
        el.matches('[inert],[hidden],[aria-hidden="true" i],[aria-disabled="true" i],dialog:not([open]),details:not([open])') ||
        el.getAttribute('data-df-search')?.trim() === 'off' || (el.hasAttribute('popover') && !popoverOpen(el))) return false;
    const panel = containerPresenter(el);
    if (panel && panelState(panel) !== true) return false;
    const style = win.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' ||
        style.opacity === '0' || style.contentVisibility === 'hidden') return false;
  }
  if (!reached || !node.getClientRects().length || node.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false) return false;
  const { width, height } = node.getBoundingClientRect();
  return width > 0 && height > 0;
}

// Plan only. A later visible match must win over opening any hidden duplicate.
// Rebuild the chain after every presentation: a panel can replace its entire subtree.
export function planPresentation(node: HTMLElement, root?: HTMLElement): PresentationPlan | undefined {
  if (root && !containsOpenNode(root, node)) return 'manual_required';
  // A plan can outlive the subtree or registration it inspected. Do not act on
  // a stale panel after an abort, ownership change, or newly disabled ancestor.
  function current(signal: AbortSignal, element: HTMLElement, kind: string) {
    if (signal.aborted || !node.isConnected) return false;
    const next = planPresentation(node, root);
    return typeof next === 'object' && next.element === element && next.kind === kind;
  }
  const path: HTMLElement[] = [];
  for (let el: HTMLElement | null = node; el; el = composedParent(el)) {
    if (el.matches('[inert],[aria-disabled="true"],:disabled')) return 'disabled';
    if (el.getAttribute('data-df-search')?.trim() === 'off' || (root && el !== root && foreignRoot(el))) return 'manual_required';
    path.unshift(el);
    if (el === root || el.hasAttribute('data-deviceforge-plugin') || el.hasAttribute('data-host-surface-overlay')) break;
  }
  if (root && path[0] !== root) return 'manual_required';
  for (const element of path) {
    const panel = containerPresenter(element);
    if (panel) {
      const open = panelState(panel);
      if (open === undefined) return 'manual_required';
      if (!open) {
        return { element, kind: panel.kind, run: signal =>
          current(signal, element, panel.kind) && containerPresenter(element) === panel && panel.present(signal) };
      }
    }
    if (element.matches('[hidden],[aria-hidden="true"],dialog:not([open])') ||
      element.style.display === 'none' || element.style.visibility === 'hidden') return 'manual_required';
    if (element !== node && element.matches('details:not([open])')) {
      const summary = element.querySelector<HTMLElement>(':scope > summary');
      if (!summary || !path.includes(summary)) return {
        element, kind: 'details', run(signal) {
          if (!current(signal, element, 'details')) return false;
          (element as HTMLDetailsElement).open = true;
          return element.hasAttribute('open');
        },
      };
    }
    if (element.hasAttribute('popover') && !popoverOpen(element)) {
      if (typeof element.showPopover !== 'function') return 'manual_required';
      return { element, kind: 'popover', run(signal) {
        if (!current(signal, element, 'popover')) return false;
        try { element.showPopover(); } catch { return false; }
        return popoverOpen(element);
      } };
    }
  }
  return undefined;
}

// Lazy tab content may disappear entirely. Keep only weak references to its
// enclosing host panels, scoped to the actual observed mount, never selectors.
type Trail = { root: WeakRef<HTMLElement>; signal: AbortSignal; panels: WeakRef<HTMLElement>[] };
const trails = new WeakMap<IndexedControl, Trail>();
export function rememberPanels(items: IndexedControl[]) {
  for (const item of items) {
    if (!item.nodes.size) continue;
    if (item.nodes.size !== 1) { trails.delete(item); continue; }
    for (const [node, instance] of item.nodes) {
      if (!node.isConnected) continue;
      trails.delete(item);
      const { root, signal } = instance;
      if (!hasContainerPresenters(root.ownerDocument)) continue;
      const panels = [];
      for (let el = composedParent(node); el; el = composedParent(el)) {
        if (containerPresenter(el)) panels.push(new WeakRef(el));
        if (el === root) break;
      }
      if (panels.length) trails.set(item, { root: new WeakRef(root), signal, panels });
    }
  }
}

export function rememberedPlan(item: IndexedControl) {
  const trail = trails.get(item);
  const root = trail?.root.deref();
  if (item.signal.aborted) return;
  if (trail && !trail.signal.aborted && root?.isConnected) {
    for (const ref of trail.panels) {
      const panel = ref.deref();
      if (!panel?.isConnected || !containerPresenter(panel)) continue;
      const plan = planPresentation(panel, root);
      if (plan) return plan;
    }
  }
  return virtualPlan(item, (node, root) => planPresentation(node, root) === undefined);
}
