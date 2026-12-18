import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { gsap } from 'gsap';
import type { MarketplaceEntry } from '../../model/index.ts';
import { resourceKey } from './identity.ts';
import { useReducedMotion } from './react-bits/animated-content.tsx';

type CoverUsage = 'catalogue' | 'inspector';
interface CoverOrigin {
  key: string;
  usage: CoverUsage;
  framing: 'compact' | 'cropped' | 'feature' | 'thumbnail';
  rectangle: DOMRect;
  icon: DOMRect | undefined;
}
interface TransitionContext {
  active: boolean;
  inspecting: boolean;
  reduced: boolean;
  origin: RefObject<CoverOrigin | null>;
  capture(element: HTMLElement | null): void;
}
const CoverTransition = createContext<TransitionContext | null>(null);

function coverFraming(element: HTMLElement, rectangle: DOMRect): CoverOrigin['framing'] {
  const framing = element.getAttribute('data-cover-framing');
  if (framing === 'feature' || framing === 'thumbnail') return framing;
  // 布局宽度不受在途变换影响；窄幅完整轮廓与大幅裁切轮廓各自停稳。
  return (element.clientWidth || rectangle.width) <= 200 ? 'compact' : 'cropped';
}

function visibleRectangle(element: HTMLElement): DOMRect | null {
  if (!element.isConnected || element.ownerDocument.hidden || element.closest('[hidden],[inert]')) return null;
  const view = element.ownerDocument.defaultView;
  if (!view) return null;
  const rectangle = element.getBoundingClientRect();
  const values = [rectangle.x, rectangle.y, rectangle.width, rectangle.height];
  if (!values.every(Number.isFinite) || rectangle.width <= 0 || rectangle.height <= 0 ||
    rectangle.left < 0 || rectangle.top < 0 || rectangle.right > view.innerWidth || rectangle.bottom > view.innerHeight) return null;
  for (let parent: HTMLElement | null = element; parent; parent = parent.parentElement) {
    const style = view.getComputedStyle(parent);
    if (style.display === 'none' || style.visibility === 'hidden') return null;
    if (parent === element || !/(auto|scroll|hidden|clip)/u.test(`${style.overflow} ${style.overflowX} ${style.overflowY}`)) continue;
    const bounds = parent.getBoundingClientRect();
    if (bounds.width > 0 && bounds.height > 0 && (rectangle.left < bounds.left || rectangle.right > bounds.right ||
      rectangle.top < bounds.top || rectangle.bottom > bounds.bottom)) return null;
  }
  return rectangle;
}

function clearPath(element: HTMLElement, source: DOMRect, target: DOMRect): boolean {
  const view = element.ownerDocument.defaultView;
  if (!view) return false;
  const sweep = { left: Math.min(source.left, target.left), top: Math.min(source.top, target.top),
    right: Math.max(source.right, target.right), bottom: Math.max(source.bottom, target.bottom) };
  if (sweep.left < 0 || sweep.top < 0 || sweep.right > view.innerWidth || sweep.bottom > view.innerHeight) return false;
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const style = view.getComputedStyle(parent);
    if (!/(auto|scroll|hidden|clip)/u.test(`${style.overflow} ${style.overflowX} ${style.overflowY}`)) continue;
    const bounds = parent.getBoundingClientRect();
    if (bounds.width > 0 && bounds.height > 0 && (sweep.left < bounds.left || sweep.right > bounds.right ||
      sweep.top < bounds.top || sweep.bottom > bounds.bottom)) return false;
  }
  const surface = element.closest('[data-marketplace-studio]') ?? element.ownerDocument;
  for (const obstacle of surface.querySelectorAll<HTMLElement>('[data-cover-obstacle]')) {
    if (obstacle.closest('[hidden],[inert]')) continue;
    const bounds = obstacle.getBoundingClientRect();
    if (bounds.width > 0 && bounds.height > 0 && sweep.left < bounds.right && sweep.right > bounds.left &&
      sweep.top < bounds.bottom && sweep.bottom > bounds.top) return false;
  }
  return true;
}

export function StudioCoverTransition({ active, inspecting, children }: { active: boolean; inspecting: boolean; children: ReactNode }) {
  const origin = useRef<CoverOrigin | null>(null);
  const reduced = useReducedMotion();
  // 子封面先消费本次测量，布局交接结束后丢弃未匹配的旧快照。
  useLayoutEffect(() => { origin.current = null; }, [active, reduced, inspecting]);
  const capture = useCallback((element: HTMLElement | null) => {
    origin.current = null;
    if (!active || reduced || !element) return;
    const cover = element.matches('[data-studio-cover]') ? element : element.querySelector<HTMLElement>('[data-studio-cover]');
    if (!cover) return;
    const key = cover.getAttribute('data-studio-cover-key');
    const usage = cover.getAttribute('data-cover-usage');
    const rectangle = visibleRectangle(cover);
    if (!key || (usage !== 'catalogue' && usage !== 'inspector') || !rectangle) return;
    const icon = cover.querySelector<HTMLElement>('[data-cover-icon]');
    origin.current = { key, usage, framing: coverFraming(cover, rectangle), rectangle, icon: icon?.getBoundingClientRect() };
  }, [active, reduced]);
  const value = useMemo(() => ({ active, inspecting, reduced, origin, capture }), [active, inspecting, reduced, capture]);
  return <CoverTransition.Provider value={value}>{children}</CoverTransition.Provider>;
}

const ignoreOrigin = (_element: HTMLElement | null) => undefined;
export function useStudioCoverOrigin() { return useContext(CoverTransition)?.capture ?? ignoreOrigin; }

export function useStudioCoverHandoff(entry: MarketplaceEntry, usage: CoverUsage, ref: RefObject<HTMLDivElement | null>) {
  const transition = useContext(CoverTransition);
  const key = resourceKey(entry);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!transition || !element || !transition.active || transition.reduced ||
      (usage === 'inspector') !== transition.inspecting) return;
    const origin = transition.origin.current;
    if (!origin || origin.key !== key || origin.usage === usage) return;
    transition.origin.current = null;
    const destination = visibleRectangle(element);
    const view = element.ownerDocument.defaultView;
    if (!destination || !view || origin.framing !== coverFraming(element, destination) || !clearPath(element, origin.rectangle, destination)) return;
    if (origin.framing === 'thumbnail' || origin.framing === 'feature' && Math.abs(origin.rectangle.width / origin.rectangle.height - destination.width / destination.height) > 0.03) return;
    const scaleX = origin.rectangle.width / destination.width;
    const scaleY = origin.rectangle.height / destination.height;
    const subjects = ([['[data-cover-icon]', origin.icon]] as const).flatMap(([selector, source]) => {
      const subject = element.querySelector<HTMLElement>(selector);
      if (!subject || !source || source.width <= 0 || source.height <= 0 || view.getComputedStyle(subject).display === 'none') return [];
      const target = subject.getBoundingClientRect();
      return target.width > 0 && target.height > 0 ? [{ subject, source, target }] : [];
    });
    const context = gsap.context(() => {
      gsap.fromTo(element, { x: origin.rectangle.x - destination.x, y: origin.rectangle.y - destination.y,
        scaleX, scaleY, transformOrigin: '0 0', zIndex: 10 }, {
        x: 0, y: 0, scaleX: 1, scaleY: 1, duration: 0.32, ease: 'power3.out',
        clearProps: 'transform,transformOrigin,zIndex', overwrite: 'auto',
      });
      const label = element.querySelector<HTMLElement>('[data-cover-label]');
      if (label) gsap.fromTo(label, { opacity: 0 }, { opacity: 0, duration: 0.32, clearProps: 'opacity' });
      // 图标独立抵消封面缩放；类别在运动期间隐藏，停稳后沿最终布局显示。
      for (const { subject, source, target } of subjects) {
        const setX = gsap.quickSetter(subject, 'x', 'px');
        const setY = gsap.quickSetter(subject, 'y', 'px');
        const setScaleX = gsap.quickSetter(subject, 'scaleX');
        const setScaleY = gsap.quickSetter(subject, 'scaleY');
        gsap.fromTo(subject, {
          x: (source.x - origin.rectangle.x) / scaleX - (target.x - destination.x),
          y: (source.y - origin.rectangle.y) / scaleY - (target.y - destination.y),
          scaleX: source.width / target.width / scaleX, scaleY: source.height / target.height / scaleY,
          transformOrigin: '0 0',
        }, { x: 0, y: 0, scaleX: 1, scaleY: 1, opacity: 1, duration: 0.32, ease: 'power3.out',
          clearProps: 'transform,transformOrigin,opacity', overwrite: 'auto', onUpdate: () => {
            const currentX = Number(gsap.getProperty(element, 'x'));
            const currentY = Number(gsap.getProperty(element, 'y'));
            const currentScaleX = Number(gsap.getProperty(element, 'scaleX'));
            const currentScaleY = Number(gsap.getProperty(element, 'scaleY'));
            if (!currentScaleX || !currentScaleY) return;
            const progress = Math.max(0, Math.min(1, scaleX !== 1 ? (currentScaleX - scaleX) / (1 - scaleX)
              : scaleY !== 1 ? (currentScaleY - scaleY) / (1 - scaleY)
                : origin.rectangle.x !== destination.x ? 1 - currentX / (origin.rectangle.x - destination.x)
                  : origin.rectangle.y !== destination.y ? 1 - currentY / (origin.rectangle.y - destination.y) : 1));
            if (progress >= 1) return;
            setX((source.x + (target.x - source.x) * progress - destination.x - currentX) / currentScaleX - (target.x - destination.x));
            setY((source.y + (target.y - source.y) * progress - destination.y - currentY) / currentScaleY - (target.y - destination.y));
            setScaleX((source.width + (target.width - source.width) * progress) / target.width / currentScaleX);
            setScaleY((source.height + (target.height - source.height) * progress) / target.height / currentScaleY);
          } });
      }
    }, element);
    let reverted = false;
    const settle = () => { if (!reverted) { reverted = true; context.revert(); } };
    const document = element.ownerDocument;
    const onVisibilityChange = () => {
      if (!document.hidden) return;
      transition.origin.current = null;
      settle();
    };
    view.addEventListener('resize', settle);
    view.addEventListener('scroll', settle, true);
    document.addEventListener('visibilitychange', onVisibilityChange);
    onVisibilityChange();
    return () => {
      settle();
      view.removeEventListener('resize', settle);
      view.removeEventListener('scroll', settle, true);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [transition, key, usage, ref]);
}
