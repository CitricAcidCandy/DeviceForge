import { liveNodes, virtualScope, type IndexedControl } from './function-index.ts';
import { composedParent, containsOpenNode } from './control-shadow.ts';
import { safeViewport } from './control-semantics.ts';

// Bound both the work and the distance sampled. Never chase a growing list.
const maxMoves = 24;
function offsets(start: number, last: number, height: number, remembered?: number) {
  const values = new Set<number>([start]);
  if (remembered !== undefined) values.add(Math.max(0, Math.min(last, remembered)));
  const stride = Math.max(1, Math.floor(height * 0.85));
  for (let i = 1; i <= 2; ++i) {
    values.add(Math.min(last, start + stride * i));
    values.add(Math.max(0, start - stride * i));
  }
  const count = Math.min(maxMoves - values.size, Math.ceil(last / stride));
  for (let i = 0; i <= count; ++i) values.add(Math.round(last * i / count));
  values.delete(start);
  return values;
}

function shown(node: HTMLElement) {
  const win = node.ownerDocument.defaultView;
  if (!win || !node.isConnected) return false;
  for (let el: HTMLElement | null = node; el; el = composedParent(el)) {
    if (el.matches('[hidden],[aria-hidden="true" i],[inert],[aria-disabled="true" i],dialog:not([open]),details:not([open])')) return false;
    const style = win.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' ||
        style.opacity === '0' || style.contentVisibility === 'hidden') return false;
  }
  return node.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false;
}

// Wait for a render and the mount observer's 60 ms batch. Do not synthesize a
// scroll event or force a synchronous reindex of the containing plugin.
function settle(signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const timer = setTimeout(done, 100);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    if (signal.aborted) done();
    else signal.addEventListener('abort', done, { once: true });
  });
}

export function virtualPlan(item: IndexedControl, open: (node: HTMLElement, root: HTMLElement) => boolean) {
  const scope = virtualScope(item);
  if (!scope || item.nodes.size) return;
  const { mount, viewport, top } = scope;
  const { root } = mount;
  const height = viewport.clientHeight, last = viewport.scrollHeight - height;
  if (!(height > 0 && last > 0 && Number.isFinite(last)) || !safeViewport(viewport, root)) return;
  const { title, type, publicAnchor } = item;
  return { element: viewport, kind: 'virtual-list', async run(request: AbortSignal, allowed?: () => boolean) {
    const signal = AbortSignal.any([request, mount.signal, item.signal]);
    const start = viewport.scrollTop;
    let written = start, committed = false;
    const current = () => !signal.aborted && (!allowed || allowed()) && viewport.scrollTop === written &&
      item.title === title && item.type === type && (!publicAnchor || item.publicAnchor) &&
      mount.viewports.has(viewport) && safeViewport(viewport, root) && shown(viewport) && open(viewport, root);
    try {
      if (!current() || virtualScope(item)?.mount !== mount) return false;
      const moves = offsets(start, last, height, top);
      // Give an already pending dynamic mount priority over any movement.
      for (const offset of [start, ...moves]) {
        if (!current() || virtualScope(item)?.viewport !== viewport) return false;
        if (offset !== start && !item.nodes.size) {
          written = offset;
          viewport.scrollTop = offset;
          if (Math.abs(viewport.scrollTop - offset) > 1) return false;
          written = viewport.scrollTop;
        }
        await settle(signal);
        if (!current()) return false;
        const matches = liveNodes(item);
        if (!matches.length) continue;
        const [node, instance] = matches[0]!;
        if (matches.length !== 1 || instance.root !== root || instance.signal !== mount.signal ||
            instance.meta.disabled || instance.meta.type !== type || !shown(node) || !open(node, root) ||
            !node.getClientRects().length) return false;
        // A parallel lazy mount elsewhere wins, but does not own this scroll.
        committed = containsOpenNode(viewport, node) && virtualScope(item)?.viewport === viewport;
        return true;
      }
      return false;
    } finally {
      // Never overwrite an intervening user scroll. Cancellation, failure and
      // unloading all leave the original viewport at its previous position.
      if (!committed && written !== start && viewport.scrollTop === written &&
          (!viewport.isConnected || containsOpenNode(root, viewport))) viewport.scrollTop = start;
    }
  } };
}
