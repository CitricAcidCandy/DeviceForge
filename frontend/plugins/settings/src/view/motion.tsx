import { useLayoutEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { gsap } from 'gsap';

function canAnimate(element: HTMLElement) {
  return !document.hidden && !element.parentElement?.closest('[hidden], .reduce-motion') &&
    typeof window.matchMedia === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function useSettingsArrival(active: boolean, identity: string): RefObject<HTMLDivElement | null> {
  const target = useRef<HTMLDivElement>(null);
  const observed = useRef(identity);
  useLayoutEffect(() => {
    const changed = observed.current !== identity;
    observed.current = identity;
    const element = target.current;
    if (!active || !changed || !element || !canAnimate(element) || !element.getClientRects().length) return;
    const animation = gsap.fromTo(element, { opacity: 0, y: 6 }, {
      opacity: 1, y: 0, duration: 0.18, ease: 'power2.out', clearProps: 'opacity,transform',
    });
    const stop = () => { animation.kill(); gsap.set(element, { clearProps: 'opacity,transform' }); };
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    document.addEventListener('visibilitychange', stop);
    window.addEventListener('resize', stop);
    preference.addEventListener('change', stop);
    return () => {
      stop(); document.removeEventListener('visibilitychange', stop);
      window.removeEventListener('resize', stop); preference.removeEventListener('change', stop);
    };
  }, [active, identity]);
  return target;
}

export function SettingsReveal({ open, active = true, id, label, children, className = '', contentIdentity }: {
  readonly open: boolean;
  readonly active?: boolean;
  readonly id?: string;
  readonly label?: string;
  readonly children: ReactNode;
  readonly className?: string;
  readonly contentIdentity?: string;
}) {
  const target = useRef<HTMLElement>(null);
  const previous = useRef(open);
  useLayoutEffect(() => {
    const element = target.current;
    if (!element) return;
    const changed = previous.current !== open;
    const wasOpen = previous.current;
    previous.current = open;
    if (!open && element.contains(document.activeElement) && id && active) {
      const trigger = [...document.querySelectorAll<HTMLButtonElement>('button[aria-controls]')]
        .find((button) => button.getAttribute('aria-controls') === id && !button.closest('[hidden]'));
      trigger?.focus({ preventScroll: true });
    }
    const settle = () => {
      element.hidden = !open;
      element.style.removeProperty('height');
      element.style.removeProperty('overflow');
    };
    if (!active || !changed || !canAnimate(element)) { settle(); return; }
    const interruptedHeight = element.style.height ? Number.parseFloat(element.style.height) : null;
    element.hidden = false;
    const height = element.scrollHeight;
    if (!height) { settle(); return; }
    const animation = gsap.fromTo(element, {
      height: interruptedHeight ?? (wasOpen ? height : 0), overflow: 'hidden',
    }, {
      height: open ? height : 0, duration: 0.24, ease: 'power2.inOut', onComplete: settle,
    });
    const stop = () => { animation.kill(); settle(); };
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    window.addEventListener('resize', stop);
    document.addEventListener('visibilitychange', stop);
    preference.addEventListener('change', stop);
    return () => {
      animation.kill(); window.removeEventListener('resize', stop);
      document.removeEventListener('visibilitychange', stop); preference.removeEventListener('change', stop);
    };
  }, [open, active, id, contentIdentity]);
  return <section ref={target} id={id} aria-label={label} aria-hidden={!open} inert={!open || !active}
    hidden={!open} className={`min-w-0 ${className}`}>{children}</section>;
}

export function SettingsComparison({ open, active, identity, current, incoming }: {
  readonly open: boolean;
  readonly active: boolean;
  readonly identity: string;
  readonly current: ReactNode;
  readonly incoming: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const previous = useRef({ open, identity });
  useLayoutEffect(() => {
    const element = frame.current, result = panel.current;
    if (!element || !result) return;
    const content = result.firstElementChild;
    const changed = previous.current.open !== open && previous.current.identity === identity;
    const wasOpen = previous.current.open;
    previous.current = { open, identity };
    const settle = () => {
      result.hidden = !open;
      element.style.removeProperty('grid-template-columns');
      element.style.removeProperty('column-gap');
      element.style.removeProperty('row-gap');
      gsap.set(result, { clearProps: 'height,overflow,opacity,transform' });
      if (content instanceof HTMLElement) content.style.removeProperty('width');
    };
    const width = element.getBoundingClientRect().width;
    if (!active || !changed || !width || !canAnimate(element)) { settle(); return; }
    result.hidden = false;
    const wide = width >= 900;
    const half = (width - 28) / 2;
    const sequence = gsap.timeline({ onComplete: settle });
    if (wide) {
      if (content instanceof HTMLElement) gsap.set(content, { width: half });
      const from = element.style.gridTemplateColumns || (wasOpen ? `${half}px ${half}px` : `${width}px 0px`);
      sequence.fromTo(element, { gridTemplateColumns: from, columnGap: element.style.columnGap || (wasOpen ? 28 : 0) }, {
        gridTemplateColumns: open ? `${half}px ${half}px` : `${width}px 0px`, columnGap: open ? 28 : 0,
        duration: 0.28, ease: 'power2.inOut',
      }, 0);
      sequence.fromTo(result, { opacity: result.style.opacity || (open ? 0 : 1) }, { opacity: open ? 1 : 0, duration: 0.16 }, open ? 0.08 : 0);
    } else {
      const height = result.scrollHeight;
      sequence.fromTo(result, {
        height: result.style.height ? Number.parseFloat(result.style.height) : wasOpen ? height : 0,
        overflow: 'hidden',
      }, { height: open ? height : 0, duration: 0.24, ease: 'power2.inOut' }, 0);
      sequence.fromTo(element, { rowGap: element.style.rowGap || (wasOpen ? 28 : 0) }, {
        rowGap: open ? 28 : 0, duration: 0.24, ease: 'power2.inOut',
      }, 0);
    }
    const stop = () => { sequence.kill(); settle(); };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver((entries) => {
      if (entries.some((entry) => Math.abs(entry.contentRect.width - width) > 1)) stop();
    }) : null;
    observer?.observe(element);
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    window.addEventListener('resize', stop);
    document.addEventListener('visibilitychange', stop);
    preference.addEventListener('change', stop);
    return () => {
      sequence.kill(); observer?.disconnect(); window.removeEventListener('resize', stop);
      document.removeEventListener('visibilitychange', stop); preference.removeEventListener('change', stop);
    };
  }, [open, active, identity]);
  return <div ref={frame} data-settings-comparison className={`grid min-w-0 gap-7 ${open ? '@min-[900px]/settings-content:grid-cols-2' : ''}`}>
    <div className="min-w-0">{current}</div>
    <div ref={panel} hidden={!open} inert={!open || !active} aria-hidden={!open} className="min-w-0 overflow-hidden">{incoming}</div>
  </div>;
}
