import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent } from 'react';
import { useReducedMotion } from './react-bits/animated-content.tsx';

export type PreviewPhase = 0 | 1 | 2;
export interface PreviewPlaybackOptions {
  identity: string;
  active?: boolean;
  interactive?: boolean;
  initialPhase?: PreviewPhase;
}

export function usePreviewPlayback({ identity, active = true, interactive = true, initialPhase = 0 }: PreviewPlaybackOptions) {
  const root = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [phase, setPhase] = useState<PreviewPhase>(reduced ? 2 : initialPhase);
  const [playing, setPlaying] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [inView, setInView] = useState(true);
  const [pageVisible, setPageVisible] = useState(true);
  const touch = useRef(false);
  const generation = useRef(0);
  const intentConsumed = useRef(false);
  const intent = hovered || focused;

  useLayoutEffect(() => {
    if (active) setPhase(reduced ? 2 : initialPhase);
  }, [identity, active]);
  useEffect(() => {
    intentConsumed.current = false;
    setHovered(false); setFocused(false);
  }, [identity]);
  useEffect(() => {
    const element = root.current;
    const document = element?.ownerDocument;
    const view = document?.defaultView;
    if (!element || !document || !view) return;
    const updateVisibility = () => setPageVisible(!document.hidden);
    updateVisibility();
    document.addEventListener('visibilitychange', updateVisibility);
    const Observer = view.IntersectionObserver;
    let observing = true;
    const observer = Observer ? new Observer((entries) => {
      if (!observing) return;
      const entry = entries.find((value) => value.target === element);
      if (entry) setInView(entry.isIntersecting);
    }, { threshold: 0.1 }) : null;
    observer?.observe(element);
    return () => {
      observing = false;
      document.removeEventListener('visibilitychange', updateVisibility);
      observer?.disconnect();
    };
  }, [identity]);
  useEffect(() => {
    const element = root.current;
    const view = element?.ownerDocument.defaultView;
    const current = ++generation.current;
    if (!intent) intentConsumed.current = false;
    if (reduced) setPhase(2);
    setPlaying(false);
    if (!element || !view || !active || !interactive || reduced || !inView || !pageVisible || !intent || intentConsumed.current || element.closest('[hidden],[inert]')) return;
    // 同一轮输入因隐藏或离屏中断后保留当前画面，重新进入才发起新一轮。
    intentConsumed.current = true;
    const schedule = (delay: number, action: () => void) => view.setTimeout(() => {
      if (generation.current === current && element.isConnected && !element.closest('[hidden],[inert]') && !element.ownerDocument.hidden) action();
    }, delay);
    const timers = [
      schedule(150, () => { setPhase(0); setPlaying(true); }),
      schedule(1550, () => setPhase(1)),
      schedule(2950, () => setPhase(2)),
      schedule(4350, () => setPlaying(false)),
    ];
    return () => { generation.current++; timers.forEach((timer) => view.clearTimeout(timer)); };
  }, [active, identity, inView, interactive, intent, pageVisible, reduced]);

  const handlers = {
    onPointerEnter(event: PointerEvent<HTMLDivElement>) {
      touch.current = event.pointerType === 'touch';
      if (!touch.current) setHovered(true);
    },
    onPointerLeave() { setHovered(false); },
    onFocus() { if (!touch.current) setFocused(true); },
    onBlur(event: FocusEvent<HTMLDivElement>) {
      if (!event.currentTarget.contains(event.relatedTarget)) { setFocused(false); setHovered(false); }
    },
    onKeyDown() { touch.current = false; setFocused(true); },
  };
  return { root, phase, playing, handlers };
}
