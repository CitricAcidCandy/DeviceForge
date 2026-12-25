import { controlProps, type ControlAttributes } from './control.ts';
import { useRef, useState, type ReactNode } from 'react';

interface IconRailProps extends ControlAttributes {
  label: string;
  options: readonly (ControlAttributes & { value: string; label: string; icon: ReactNode; accessibleLabel?: string })[];
  value: string;
  onChange(value: string): void;
  /** 按插入位置排序，调用方负责更新受控选项及选中项。 */
  onReorder?(from: number, to: number): void;
}

interface Drag {
  from: number;
  to: number;
  offset: number;
}

/** 等宽单选条；拖动只预览位置，松手才提交。 */
export function WorkbenchIconRail({ label, options, value, onChange, onReorder, ...attrs }: IconRailProps) {
  const start = useRef<{ pointer: number; x: number; width: number } | null>(null);
  const suppressClick = useRef(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const selected = drag?.from ?? options.findIndex(option => option.value === value);
  if (!options.length) return null;

  function cancel() {
    start.current = null;
    setDrag(null);
  }
  function translate(index: number) {
    if (!drag) return;
    if (index === drag.from) return `translateX(${drag.offset}px)`;
    if (drag.from < index && index <= drag.to) return 'translateX(-100%)';
    if (drag.to <= index && index < drag.from) return 'translateX(100%)';
  }
  return <div {...controlProps(attrs, label)} role="group" aria-label={label} className="relative isolate flex min-w-0 select-none">
    <span aria-hidden className="absolute inset-x-0 top-1 -z-10 h-[42px] rounded-full bg-secondary" />
    {selected >= 0 && <span aria-hidden
      className="absolute top-0 left-0 -z-10 h-[50px] rounded-full bg-[var(--studio-control-ink)] motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out"
      style={{ visibility: drag ? 'hidden' : undefined, width: 100 / options.length + '%', transitionDuration: drag ? '0ms' : undefined,
        transform: `translateX(calc(${selected * 100}% + ${drag?.offset ?? 0}px))` }} />}
    {options.map((option, index) => {
      const moving = drag?.from === index;
      return <button {...controlProps(option, option.label)} type="button" key={option.value}
        title={onReorder ? option.label + ' · 拖动排序或按 Alt + ← / →' : option.label}
        aria-keyshortcuts={onReorder ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined}
        aria-label={option.accessibleLabel ?? option.label} aria-pressed={selected === index}
        className={`group flex min-w-0 flex-1 flex-col items-center gap-1 text-[11px] outline-none aria-pressed:font-semibold motion-safe:transition-transform motion-safe:duration-150 ${onReorder ? 'touch-none cursor-grab active:cursor-grabbing' : 'cursor-pointer'}`}
        style={{ transform: translate(index), transitionDuration: !drag || moving ? '0ms' : undefined, zIndex: moving ? 1 : undefined }}
        onPointerDown={event => {
          if (!onReorder || !event.isPrimary || event.button !== 0 || start.current) return;
          suppressClick.current = false;
          event.currentTarget.setPointerCapture(event.pointerId);
          start.current = { pointer: event.pointerId, x: event.clientX, width: event.currentTarget.getBoundingClientRect().width };
        }}
        onPointerMove={event => {
          const origin = start.current;
          if (!origin || origin.pointer !== event.pointerId || !origin.width) return;
          const delta = event.clientX - origin.x;
          if (!suppressClick.current && Math.abs(delta) < 5) return;
          suppressClick.current = true;
          const offset = Math.max(-index * origin.width, Math.min(delta, (options.length - 1 - index) * origin.width));
          setDrag({ from: index, offset, to: index + Math.round(offset / origin.width) });
        }}
        onPointerUp={event => {
          if (start.current?.pointer !== event.pointerId) return;
          cancel();
          if (drag) {
            onReorder?.(drag.from, drag.to);
            event.currentTarget.parentElement?.querySelectorAll('button')[drag.to]?.focus({ preventScroll: true });
          }
        }}
        onPointerCancel={event => { if (start.current?.pointer === event.pointerId) cancel(); }}
        onLostPointerCapture={event => { if (start.current?.pointer === event.pointerId) cancel(); }}
        onKeyDown={event => {
          if (event.key === 'Escape' && start.current) {
            event.preventDefault();
            cancel();
          }
          if (!onReorder || start.current || !event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
          event.preventDefault();
          const to = index + (event.key === 'ArrowLeft' ? -1 : 1);
          if (!options[to]) return;
          onReorder(index, to);
          event.currentTarget.parentElement?.querySelectorAll('button')[to]?.focus({ preventScroll: true });
        }}
        onClick={event => { if (!event.detail || !suppressClick.current) onChange(option.value); }}>
        <span className={`grid h-[50px] w-full place-items-center rounded-full group-aria-pressed:text-[color:var(--studio-control-on-ink)] motion-safe:transition-[color,scale] [&>svg]:size-[19px] ${moving ? 'bg-[var(--studio-control-ink)] motion-safe:-translate-y-1 motion-safe:scale-105' : 'motion-safe:group-hover:scale-110 motion-safe:group-active:scale-90'}`}>
          {option.icon}
        </span>
        <span className="max-w-full truncate underline-offset-2 group-focus-visible:underline group-aria-pressed:no-underline">{option.label}</span>
      </button>;
    })}
  </div>;
}
