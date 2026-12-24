import type { Dispose, OverlayAccess, ShortcutAccess } from '../plugin-sdk/index.ts';
import { createShortcuts } from './global-shortcuts.ts';

interface Layer {
  dialog: HTMLDialogElement;
  previous: HTMLElement | null;
  close: Dispose;
}

const pointerEvents = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'];
const modalEvents = [
  'mousedown', 'mouseup',
  'mousemove', 'click', 'dblclick', 'contextmenu', 'wheel', 'touchstart', 'touchmove',
  'touchend', 'keydown', 'keyup', 'keypress', 'beforeinput', 'paste', 'focusin',
];

export function createGlobalInput(doc: Document): {
  forPlugin(pluginId: string, signal: AbortSignal): { shortcuts: ShortcutAccess; overlays: OverlayAccess };
  dispose: Dispose;
} {
  const scopes = new Set<() => void>();
  let disposed = false;
  const stack: Layer[] = [];
  const shortcuts = createShortcuts(doc, () => stack.length > 0);
  const target = doc.defaultView ?? doc;
  const captures = new Map<number, PointerEvent>();

  function guard(event: Event) {
    const top = stack.at(-1);
    if (top && !event.composedPath().includes(top.dialog)) {
      event.stopImmediatePropagation();
      event.preventDefault();
      if (event.type === 'focusin') top.dialog.focus({ preventScroll: true });
      return;
    }
    const pointer = event as PointerEvent;
    if (event.type === 'pointerdown' || (event.type === 'pointermove' && captures.has(pointer.pointerId)))
      captures.set(pointer.pointerId, pointer);
    if (event.type === 'pointerup' || event.type === 'pointercancel') captures.delete(pointer.pointerId);
  }
  for (const type of pointerEvents) target.addEventListener(type, guard, true);
  function guardModal(active: boolean) {
    for (const type of modalEvents) {
      if (active) target.addEventListener(type, guard, { capture: true, passive: false });
      else target.removeEventListener(type, guard, true);
    }
  }

  // 已捕获的指针不会因 showModal 自动释放。先让投屏走原来的 cancel/up 路径。
  function cancelPointers() {
    for (const [id, event] of captures) {
      captures.delete(id);
      const surface = event.target as Element;
      if (!surface.hasPointerCapture?.(id) || !doc.defaultView) continue;
      surface.releasePointerCapture(id);
      surface.dispatchEvent(new doc.defaultView.PointerEvent('pointercancel', {
        pointerId: id, pointerType: event.pointerType, clientX: event.clientX, clientY: event.clientY,
        bubbles: true, composed: true, isPrimary: event.isPrimary,
      }));
    }
  }

  function overlays(pluginId: string, parent: AbortSignal): OverlayAccess {
    return {
      version: 1,
      async open(options) {
        parent.throwIfAborted();
        cancelPointers();
        parent.throwIfAborted();
        const controller = new AbortController();
        const dialog = doc.createElement('dialog');
        dialog.dataset.deviceforgeOverlay = pluginId + ':' + options.id;
        dialog.setAttribute('aria-label', options.label);
        dialog.setAttribute('aria-modal', 'true');
        dialog.tabIndex = -1;
        const blur = options.backdrop === 'blur';
        Object.assign(dialog.style, {
          position: 'fixed', inset: '0', margin: '0', border: '0', outline: 'none',
          width: '100%', height: '100%', maxWidth: 'none', maxHeight: 'none',
          boxSizing: 'border-box', padding: '16px', display: 'flex', justifyContent: 'center',
          alignItems: options.placement === 'top-center' ? 'flex-start' : 'center',
          paddingTop: options.placement === 'top-center' ? '12vh' : '16px',
          color: 'inherit', background: options.backdrop === 'none' ? 'transparent' : 'rgba(0,0,0,.38)',
          backdropFilter: blur ? 'blur(8px)' : 'none', overscrollBehavior: 'contain', zIndex: '2147483647',
        });
        const style = doc.createElement('style');
        style.textContent = 'dialog[data-deviceforge-overlay]::backdrop { background: transparent; }';
        const panel = doc.createElement('div');
        Object.assign(panel.style, {
          width: (options.width ?? 560) + 'px', maxWidth: '100%', maxHeight: '100%', overflow: 'auto',
        });
        dialog.append(style, panel);
        let cleanup: Dispose | undefined;
        const layer: Layer = { dialog, previous: doc.activeElement as HTMLElement | null, close };
        function close() {
          const index = stack.indexOf(layer);
          if (index < 0) return;
          parent.removeEventListener('abort', dismiss);
          const above = stack[index + 1];
          if (above && dialog.contains(above.previous)) above.previous = layer.previous;
          stack.splice(index, 1);
          if (!stack.length) guardModal(false);
          controller.abort();
          if (dialog.open) dialog.close?.();
          dialog.remove();
          if (!above && layer.previous?.isConnected) layer.previous.focus?.({ preventScroll: true });
          return cleanup?.();
        }
        function dismiss() {
          try { void Promise.resolve(close()).catch(console.error); }
          catch (error) { console.error(error); }
        }
        dialog.addEventListener('cancel', event => {
          event.preventDefault();
          if (options.closeOnEscape !== false) dismiss();
        });
        dialog.addEventListener('close', dismiss);
        dialog.addEventListener('click', event => {
          if (event.target === dialog && options.closeOnOutsideClick !== false) dismiss();
        });
        dialog.addEventListener('keydown', event => {
          if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            if (options.closeOnEscape !== false) dismiss();
          }
          if (event.key !== 'Tab') return;
          const items = [...panel.querySelectorAll<HTMLElement>(
            'button,input,select,textarea,a[href],[tabindex],[contenteditable="true"]',
          )].filter(item => item.tabIndex >= 0 && !item.matches(':disabled,input[type="hidden"]') &&
            !item.closest('[hidden],[inert]'));
          const edge = event.shiftKey ? items[0] : items.at(-1);
          if (!edge || doc.activeElement === edge || !items.includes(doc.activeElement as HTMLElement)) {
            event.preventDefault();
            (event.shiftKey ? items.at(-1) : items[0])?.focus();
          }
        });
        for (const type of [...pointerEvents, ...modalEvents])
          dialog.addEventListener(type, event => event.stopPropagation());
        if (!stack.length) guardModal(true);
        stack.push(layer);
        parent.addEventListener('abort', dismiss, { once: true });
        try {
          doc.body.append(dialog);
          if (dialog.showModal) dialog.showModal();
          else dialog.open = true;
          dialog.focus({ preventScroll: true });
          controller.signal.throwIfAborted();
          cleanup = await options.mount(panel, controller.signal, dismiss);
          if (controller.signal.aborted) await cleanup();
          else if (doc.activeElement === dialog) panel.querySelector<HTMLElement>('[autofocus]')?.focus();
          return { close, signal: controller.signal };
        } catch (error) {
          close();
          throw error;
        }
      },
    };
  }
  return {
    forPlugin(pluginId, signal) {
      const scope = new AbortController();
      const release = () => {
        scopes.delete(release);
        signal.removeEventListener('abort', release);
        scope.abort();
      };
      if (disposed || signal.aborted) release();
      else {
        scopes.add(release);
        signal.addEventListener('abort', release, { once: true });
      }
      return { shortcuts: shortcuts.access(pluginId, scope.signal), overlays: overlays(pluginId, scope.signal) };
    },
    dispose() {
      disposed = true;
      for (const release of scopes) release();
      shortcuts.dispose();
      captures.clear();
      for (const type of pointerEvents) target.removeEventListener(type, guard, true);
    },
  };
}
