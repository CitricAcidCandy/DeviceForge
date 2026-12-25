import { containerPresenter, hasContainerPresenters } from '../components/ContainerPresentation/index.ts';
import { composedParent, type IndexedControl } from './function-index.ts';

type Step = {
  element: HTMLElement;
  kind: string;
  run(signal: AbortSignal): boolean | void | Promise<boolean | void>;
};
export type PresentationPlan = 'manual_required' | 'disabled' | Step;

function popoverOpen(element: HTMLElement) {
  try { return element.matches(':popover-open'); } catch { return false; }
}

// Plan only. A later visible match must win over opening any hidden duplicate.
// Rebuild the chain after every presentation: a panel can replace its entire subtree.
export function planPresentation(node: HTMLElement, root?: HTMLElement): PresentationPlan | undefined {
  const path: HTMLElement[] = [];
  for (let el: HTMLElement | null = node; el; el = composedParent(el)) {
    if (el.matches('[inert],[aria-disabled="true"],:disabled')) return 'disabled';
    if (el.matches('[data-df-search="off"]')) return 'manual_required';
    path.unshift(el);
    if (el === root || el.hasAttribute('data-deviceforge-plugin') || el.hasAttribute('data-host-surface-overlay')) break;
  }
  if (root && path[0] !== root) return 'manual_required';
  for (const element of path) {
    const panel = containerPresenter(element);
    if (panel && !panel.isOpen()) {
      return { element, kind: panel.kind, run: signal =>
        containerPresenter(element) === panel && panel.present(signal) };
    }
    if (element.matches('[hidden],[aria-hidden="true"],dialog:not([open])') ||
      element.style.display === 'none' || element.style.visibility === 'hidden') return 'manual_required';
    if (element !== node && element.matches('details:not([open])')) {
      const summary = element.querySelector<HTMLElement>(':scope > summary');
      if (!summary || !path.includes(summary)) return {
        element, kind: 'details', run() {
          (element as HTMLDetailsElement).open = true;
          return element.hasAttribute('open');
        },
      };
    }
    if (element.hasAttribute('popover') && !popoverOpen(element)) {
      if (typeof element.showPopover !== 'function') return 'manual_required';
      return { element, kind: 'popover', run() {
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
const inspected = new WeakSet<object>();
export function rememberPanels(items: IndexedControl[]) {
  for (const item of items) {
    if (!item.nodes.size) continue;
    if (item.nodes.size !== 1) { trails.delete(item); continue; }
    for (const [node, instance] of item.nodes) {
      if (!node.isConnected || inspected.has(instance)) continue;
      trails.delete(item);
      const { root, signal } = instance;
      if (!hasContainerPresenters(root.ownerDocument)) continue;
      inspected.add(instance);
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
  if (!trail || trail.signal.aborted || !root?.isConnected || item.signal.aborted) return;
  for (const ref of trail.panels) {
    const panel = ref.deref();
    if (panel?.isConnected && containerPresenter(panel)) return planPresentation(panel, root);
  }
}
