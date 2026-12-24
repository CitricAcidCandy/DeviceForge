import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { gsap } from 'gsap';

function shellReduced() {
  return typeof document !== 'undefined' && !!document.querySelector('[data-navigation-collapsed].reduce-motion');
}

export function useReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof window === 'undefined'
    || !window.matchMedia || shellReduced() || window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    const update = () => setReduced(query.matches || shellReduced());
    update();
    query.addEventListener?.('change', update);
    window.addEventListener('deviceforge:motionchange', update);
    return () => {
      query.removeEventListener?.('change', update);
      window.removeEventListener('deviceforge:motionchange', update);
    };
  }, []);
  return reduced;
}

export interface AnimatedContentProps {
  children: ReactNode;
  className?: string;
  active?: boolean;
  animationKey?: string;
  distance?: number;
  direction?: 'vertical' | 'horizontal';
  reverse?: boolean;
  duration?: number;
  delay?: number;
  stagger?: number;
  itemsSelector?: string;
  replayOnResume?: boolean;
}

export function AnimatedContent({ children, className, active = true, animationKey = '', distance = 12,
  direction = 'vertical', reverse = false, duration = 0.22, delay = 0, stagger = 0, itemsSelector,
  replayOnResume = true }: AnimatedContentProps) {
  const root = useRef<HTMLDivElement>(null);
  const lastAnimation = useRef<string | null>(null);
  const reduced = useReducedMotion();
  useLayoutEffect(() => {
    const element = root.current;
    if (!element || !active || reduced) return;
    if (!replayOnResume && lastAnimation.current === animationKey) return;
    lastAnimation.current = animationKey;
    const context = gsap.context(() => {
      const items = itemsSelector ? Array.from(element.querySelectorAll(itemsSelector))
        : stagger > 0 ? Array.from(element.children) : [];
      const targets = items.length ? items : [element];
      const axis = direction === 'horizontal' ? 'x' : 'y';
      gsap.fromTo(targets, { [axis]: distance * (reverse ? -1 : 1), opacity: 0.3 }, {
        [axis]: 0, opacity: 1, duration, delay, ease: 'power3.out',
        stagger: Math.min(stagger, 0.16 / Math.max(1, targets.length - 1)),
        overwrite: 'auto', clearProps: 'transform,opacity',
      });
    }, element);
    return () => context.revert();
  }, [active, animationKey, delay, direction, distance, duration, itemsSelector, reduced, replayOnResume, reverse, stagger]);
  return <div ref={root} data-react-bits="animated-content" className={className}>{children}</div>;
}
