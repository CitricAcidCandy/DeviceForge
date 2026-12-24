import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClipboardEvent as ReactClipboardEvent } from 'react';
import type { MirroringClipboard, MirroringControl } from '@deviceforge/business-kit/media';
import { createMediaClipboardControl } from './media-clipboard.ts';
import type { MediaClipboardState } from './media-clipboard.ts';
import type { MediaClipboardShortcut } from '@deviceforge/business-kit/media';

function copyWithSelection(text: string): void {
  const previous = document.activeElement;
  const selection = document.getSelection();
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange()) : [];
  const target = document.createElement('textarea');
  target.value = text;
  target.readOnly = true;
  target.tabIndex = -1;
  target.setAttribute('aria-hidden', 'true');
  target.style.cssText = 'position:fixed;left:-10000px;top:0;opacity:0;';
  document.body.append(target);
  try {
    target.focus({ preventScroll: true });
    target.select();
    target.setSelectionRange(0, text.length);
    if (!document.execCommand('copy')) throw new Error('浏览器未允许写入剪贴板');
  } finally {
    target.remove();
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    selection?.removeAllRanges();
    for (const range of ranges) selection?.addRange(range);
  }
}

async function writeClipboard(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
}

export function useMediaClipboard(options: {
  readonly active: boolean;
  readonly ready: boolean;
  readonly enabled: boolean;
  readonly identity: string;
  readonly clipboard: MirroringClipboard | null;
  readonly ownershipRevision?: number | null;
  readonly focused: () => boolean;
  readonly enqueue: (values: readonly MirroringControl[]) => void;
}) {
  const current = useRef(options);
  current.current = options;
  const [state, setState] = useState<MediaClipboardState>({ text: null, message: '' });
  const controller = useRef<ReturnType<typeof createMediaClipboardControl> | null>(null);
  useEffect(() => {
    if (!options.active) return;
    const clipboard = createMediaClipboardControl({
      active: () => current.current.active && current.current.ready,
      enabled: () => current.current.enabled,
      focused: () => current.current.focused(),
      foreground: () => document.visibilityState === 'visible' && document.hasFocus(),
      identity: () => current.current.identity,
      ownershipRevision: () => current.current.ownershipRevision ?? null,
      enqueue: (values) => current.current.enqueue(values),
      write: writeClipboard,
      fallback: copyWithSelection,
      changed: setState,
    });
    controller.current = clipboard;
    return () => {
      clipboard.dispose();
      if (controller.current === clipboard) controller.current = null;
      setState({ text: null, message: '' });
    };
  }, [options.active]);
  useEffect(() => { controller.current?.reset(); }, [options.identity, options.ready, options.ownershipRevision, options.enabled]);
  // 只处理新事件；恢复控制、切回页面或重新打开同步时不回放旧快照。
  const lastClipboard = useRef(options.clipboard);
  useEffect(() => {
    if (lastClipboard.current === options.clipboard) return;
    lastClipboard.current = options.clipboard;
    if (options.clipboard && options.ready && options.enabled)
      controller.current?.receive(options.clipboard.text, options.clipboard.controlRevision);
  }, [options.clipboard, options.ready, options.enabled]);
  const shortcut = useCallback((action: MediaClipboardShortcut) => controller.current?.shortcut(action) ?? false, []);
  const paste = useCallback((event: ReactClipboardEvent<HTMLCanvasElement | HTMLVideoElement>) => {
    if (!Array.from(event.clipboardData.types).includes('text/plain')) return;
    if (controller.current?.paste(event.clipboardData.getData('text/plain'))) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, []);
  return {
    ...state,
    shortcut,
    onPaste: paste,
    copySelection: () => controller.current?.copySelection(),
    copyToComputer: () => controller.current?.copyToComputer(),
  };
}
