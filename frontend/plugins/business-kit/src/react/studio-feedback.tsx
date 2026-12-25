import { controlProps, type ControlAttributes } from './control.ts';
import type { ReactNode } from 'react';
import { Check, Plus, Info, X } from 'lucide-react';
import { hostUi } from '@deviceforge/plugin-sdk';

interface Reading {
  label: string;
  percent: number;
}
function percentage(value: number) {
  return Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : 0;
}

export function WorkbenchProgressRing({ label, percent }: Reading) {
  const value = percentage(percent);
  return <div className="studio-ring" role="progressbar" aria-label={label} aria-valuenow={value}>
    <svg aria-hidden viewBox="0 0 100 100" fill="none">
      <g stroke="var(--muted-foreground)" strokeWidth="1.5">
        {Array.from({ length: 25 }, (_, i) => <path key={i} d={i % 4 ? 'M50 2v3' : 'M50 1v6'}
          transform={`rotate(${-135 + i * 11.25} 50 50)`} />)}
      </g>
      <g transform="rotate(135 50 50)" strokeWidth="8" strokeLinecap="round" strokeDasharray="75 100">
        <circle cx="50" cy="50" r="37" pathLength="100" stroke="var(--accent)" />
        <circle cx="50" cy="50" r="37" pathLength="100" stroke="var(--studio-control-ink)" strokeDashoffset={75 - value * .75} />
      </g>
      <circle className="studio-ring-tip" cx="50" cy="13" r="5" fill="var(--studio-control-accent)"
        stroke="var(--studio-control-ink)" strokeWidth="2.5" style={{ transform: `rotate(${value * 2.7 - 135}deg)` }} />
    </svg>
    <strong>{value}<small>%</small></strong>
  </div>;
}

export function WorkbenchMeter({ label, percent }: Reading) {
  const value = percentage(percent);
  return <div className="studio-meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
    <span>{label}</span><strong>{value}%</strong>
    <span aria-hidden><span style={{ width: value + '%' }} /></span>
  </div>;
}

export function WorkbenchTimeline({ label, items }: {
  label: string;
  items: readonly { id: string; label: string; meta?: string; state: 'done' | 'current' | 'waiting' }[];
}) {
  return <ol className="studio-timeline" aria-label={label}>
    {items.map((item, index) => <li key={item.id} data-status={item.state} aria-current={item.state === 'current' ? 'step' : undefined}>
      <span aria-hidden>{item.state === 'done' ? <Check size={14} /> : String(index + 1).padStart(2, '0')}</span>
      <span><span className="sr-only">{item.state === 'done' ? '已完成' : item.state === 'current' ? '进行中' : '等待中'}：</span>
        {item.label}</span>
      {item.meta && <small>{item.meta}</small>}
    </li>)}
  </ol>;
}

export function WorkbenchDisclosure({ label, children, defaultOpen = false, ...attrs }: ControlAttributes & {
  label: string; children: ReactNode; defaultOpen?: boolean;
}) {
  return <details data-df-search={attrs['data-df-search']} className="studio-disclosure" open={defaultOpen}>
    <summary {...controlProps(attrs, label)}>{label}<Plus size={16} aria-hidden /></summary>
    <div>{children}</div>
  </details>;
}

export function WorkbenchNotice({ children, onDismiss }: { children: ReactNode; onDismiss?: () => void }) {
  const { Button } = hostUi();
  return <div className="studio-notice">
    <Info aria-hidden size={18} /><span role="status">{children}</span>
    {onDismiss && <Button type="button" variant="ghost" size="icon-xs" aria-label="关闭提示" onClick={onDismiss}>
      <X aria-hidden />
    </Button>}
  </div>;
}

export function WorkbenchShortcut({ keys }: { keys: readonly string[] }) {
  return <kbd className="studio-shortcut">{keys.map((key, index) =>
    <kbd key={index}>{key}</kbd>)}</kbd>;
}
