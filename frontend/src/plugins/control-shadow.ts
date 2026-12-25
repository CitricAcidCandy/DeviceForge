// Never jump out of a closed tree, even when handed a reference to its child.
export function composedParent(el: HTMLElement): HTMLElement | null;
export function composedParent(el: Element): Element | null;
export function composedParent(el: Element): Element | null {
  if (el.assignedSlot) return el.assignedSlot;
  if (el.parentElement) return el.parentElement;
  const parent = el.parentNode;
  return parent?.nodeType === 11 && 'mode' in parent && parent.mode === 'open'
    ? (parent as ShadowRoot).host : null;
}

// Slot projection changes visual ancestry, not authorization. A node supplied
// by an outer tree must not become a descendant of a mount inside that slot.
export function containsOpenNode(root: Element, node: Element): boolean {
  for (let current = node; !root.contains(current);) {
    const tree = current.getRootNode();
    if (tree.nodeType !== 11 || !('mode' in tree) || tree.mode !== 'open') return false;
    current = (tree as ShadowRoot).host;
  }
  return true;
}

type Refresh = () => void;
const mounts = new WeakMap<Element, Set<Refresh>>();
export function foreignRoot(el: Element) {
  return mounts.has(el) || el.hasAttribute('data-deviceforge-plugin') || el.hasAttribute('data-host-surface-overlay');
}

// Registering a nested root need not change any DOM attribute. Recheck the
// enclosing observer, including controls whose label referred to the new root.
export function registerMount(root: HTMLElement, refresh: Refresh) {
  const listeners = mounts.get(root) ?? new Set<Refresh>();
  mounts.set(root, listeners);
  listeners.add(refresh);
  function invalidateParent() {
    for (let el = composedParent(root); el; el = composedParent(el)) {
      const parent = mounts.get(el);
      if (parent) {
        for (const update of parent) update();
        return;
      }
    }
  }
  invalidateParent();
  return () => {
    listeners.delete(refresh);
    if (!listeners.size) mounts.delete(root);
    invalidateParent();
  };
}

const attributes = [
  'hidden', 'disabled', 'aria-hidden', 'aria-disabled', 'role', 'aria-label', 'aria-labelledby',
  'title', 'placeholder', 'type', 'open', 'inert', 'data-df-search', 'data-df-control-id', 'data-df-title',
  'data-df-group', 'data-df-keywords', 'data-df-description', 'data-df-priority', 'data-df-public',
  'data-deviceforge-plugin', 'data-host-surface-overlay', 'contenteditable', 'aria-live', 'class',
  'data-deviceforge-virtual', 'data-df-virtual', 'aria-rowcount',
  'slot', 'name', 'id', 'for', 'aria-current', 'aria-haspopup', 'aria-expanded',
];
const hostTag = /^(?:article|aside|blockquote|body|div|footer|h[1-6]|header|main|nav|p|section|span|.*-.*)$/;

export function watchOpenTrees(root: HTMLElement, Observer: typeof MutationObserver,
  changes: (records: MutationRecord[]) => void, added: (host: HTMLElement) => void,
  allowed: (host: HTMLElement) => boolean) {
  const watchers = new Map<HTMLElement | ShadowRoot, MutationObserver>();
  const candidates = new Set<HTMLElement>();
  const slotsChanged = () => added(root);
  function watch(tree: HTMLElement | ShadowRoot) {
    if (watchers.has(tree)) return;
    const observer = new Observer(changes);
    observer.observe(tree, { subtree: true, childList: true, characterData: true,
      attributes: true, attributeFilter: attributes });
    tree.addEventListener('slotchange', slotsChanged);
    watchers.set(tree, observer);
  }
  function release(tree: HTMLElement | ShadowRoot, observer: MutationObserver) {
    observer.disconnect();
    tree.removeEventListener('slotchange', slotsChanged);
    watchers.delete(tree);
  }
  watch(root);
  // attachShadow itself emits no mutation. Probe only potential hosts without
  // a known open tree, not their content or the entire document.
  const timer = setInterval(() => {
    for (const host of candidates) {
      if (host.shadowRoot && allowed(host)) {
        candidates.delete(host);
        added(host);
      }
    }
  }, 350);
  timer.unref?.();
  return {
    visit(area: HTMLElement, inspect: (el: HTMLElement) => void) {
      const stack = [area];
      function pushChildren(parent: ParentNode) {
        for (let child = parent.lastElementChild; child; child = child.previousElementSibling)
          stack.push(child as HTMLElement);
      }
      while (stack.length) {
        const el = stack.pop()!;
        if (el !== root && (foreignRoot(el) || (el.assignedSlot && !allowed(el)))) continue;
        if (el.hasAttribute('data-df-search') && el.getAttribute('data-df-search')?.trim() === 'off') continue;
        if (el !== root) inspect(el);
        pushChildren(el);
        if (!hostTag.test(el.localName)) continue;
        const shadow = el.shadowRoot;
        if (!shadow) candidates.add(el);
        else {
          candidates.delete(el);
          watch(shadow);
          pushChildren(shadow);
        }
      }
    },
    prune() {
      for (const host of candidates) if (!allowed(host)) candidates.delete(host);
      for (const [tree, observer] of watchers)
        if (tree !== root && 'host' in tree && !allowed(tree.host as HTMLElement)) release(tree, observer);
    },
    close() {
      clearInterval(timer);
      candidates.clear();
      for (const [tree, observer] of watchers) release(tree, observer);
    },
  };
}
