import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';

export type SceneVariables = CSSProperties & Record<`--market-${string}`, string | number>;

export function useSceneMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const preference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!preference) return;
    const update = () => setReduced(preference.matches);
    update();
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  }, []);
  return reduced;
}

export function useSceneInput(count: number) {
  const [position, setPosition] = useState(0);
  const sceneRef = useRef<HTMLElement | null>(null);
  const gesture = useRef<{ pointerId: number; left: number; top: number } | null>(null);
  const step = (direction: number) => { if (count > 1) setPosition((current) => current + direction); };
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || count < 2) return;
    let lastWheel = 0;
    let distance = 0;
    let handled = false;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY) * 1.4) return;
      const now = performance.now();
      if (now - lastWheel > 180) { distance = 0; handled = false; }
      lastWheel = now;
      event.preventDefault();
      if (handled) return;
      distance += event.deltaX * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scene.clientWidth || 800 : 1);
      if (Math.abs(distance) < 48) return;
      handled = true;
      setPosition((current) => current + Math.sign(distance));
    };
    scene.addEventListener('wheel', wheel, { passive: false });
    return () => scene.removeEventListener('wheel', wheel);
  }, [count]);
  const pointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || event.isPrimary === false || count < 2 ||
      event.target instanceof Element && event.target.closest('button, a, input, textarea, select, [contenteditable="true"]')) return;
    gesture.current = { pointerId: event.pointerId, left: event.clientX, top: event.clientY };
  };
  const pointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const start = gesture.current;
    if (!start || start.pointerId !== event.pointerId) return;
    const horizontal = event.clientX - start.left;
    const vertical = event.clientY - start.top;
    if (Math.abs(vertical) > 24 && Math.abs(vertical) >= Math.abs(horizontal)) {
      gesture.current = null;
      return;
    }
    if (Math.abs(horizontal) < 48 || Math.abs(horizontal) <= Math.abs(vertical) * 1.4) return;
    gesture.current = null;
    step(horizontal < 0 ? 1 : -1);
  };
  return {
    position, sceneRef, step,
    onPointerDown: pointerDown,
    onPointerMove: pointerMove,
    onPointerUp: () => { gesture.current = null; },
    onPointerCancel: () => { gesture.current = null; },
    onPointerLeave: () => { gesture.current = null; },
  };
}
