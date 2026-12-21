import { useRef, type PointerEvent, type ReactNode } from 'react';
import { CircleStop } from 'lucide-react';

interface Props {
  label: string;
  name: string;
  landscape: boolean;
  disabled: boolean;
  activate: () => void;
  stop: (() => void) | undefined;
  children: ReactNode;
}

interface Drag {
  id: number;
  x: number;
  y: number;
  landscape: boolean;
  threshold: number;
  scrolling: boolean;
}

export function RecentTaskButton({ label, name, landscape, disabled, activate, stop, children }: Props) {
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);

  function down(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0 || disabled) return;
    suppressClick.current = false;
    if (!stop) return;
    const button = event.currentTarget;
    const size = landscape ? button.offsetHeight : button.offsetWidth;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, landscape,
      threshold: Math.max(36, Math.min(64, size * 0.42)), scrolling: false };
    button.setPointerCapture?.(event.pointerId);
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return false;
    const dx = start.x - event.clientX, dy = start.y - event.clientY;
    const distance = landscape ? dy : dx;
    const across = Math.abs(landscape ? dx : dy);
    if (!suppressClick.current && Math.hypot(dx, dy) < 7) return false;
    if (!suppressClick.current) start.scrolling = across > Math.abs(distance);
    suppressClick.current = true;
    if (start.scrolling || landscape !== start.landscape || disabled || !stop) return false;
    const button = event.currentTarget;
    const offset = Math.max(0, Math.min(distance, start.threshold * 1.6));
    const ready = distance >= start.threshold && distance > across;
    button.style.setProperty('--recent-drag', `-${offset}px`);
    button.toggleAttribute('data-dragging', offset > 0);
    button.toggleAttribute('data-release', ready);
    return ready;
  }

  function cancel(event: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    const button = event.currentTarget;
    button.style.removeProperty('--recent-drag');
    button.removeAttribute('data-dragging');
    button.removeAttribute('data-release');
  }

  const hint = stop ? ` · ${landscape ? '上拖' : '左拖'}松开停止应用` : '';
  return <button type="button" title={`${label} · ${name}${hint}`} aria-label={`切换到 ${label}`}
    disabled={disabled} aria-keyshortcuts={stop ? 'Delete' : undefined}
    onPointerDown={down} onPointerMove={move} onPointerCancel={cancel} onLostPointerCapture={cancel}
    onPointerUp={(event) => {
      const ready = move(event);
      cancel(event);
      if (ready) stop?.();
    }}
    onKeyDown={(event) => {
      if (event.key === 'Delete' && !event.repeat && !disabled) stop?.();
    }}
    onClick={(event) => {
      if (!suppressClick.current || event.detail === 0) activate();
    }}>
    {stop && <span className="studio-recent-stop" aria-hidden="true"><CircleStop size={19} /></span>}
    <span className="studio-recent-card">
      {children}
      <span className="studio-recent-label">{label}</span>
    </span>
  </button>;
}
