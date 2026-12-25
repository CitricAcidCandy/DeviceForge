import { controlProps, type ControlAttributes } from './control.ts';
import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { hostUi } from '@deviceforge/plugin-sdk';

interface ChoiceCardProps extends ControlAttributes {
  icon: ReactNode;
  label: string;
  hint?: ReactNode;
  selected: boolean;
  onSelect(): void;
}

/** 紧凑的单选操作卡，尾部在附加信息和选中标记间切换。 */
export function WorkbenchChoiceCard({ icon, label, hint, selected, onSelect, ...attrs }: ChoiceCardProps) {
  const { Button } = hostUi();
  return <Button {...controlProps(attrs, label)} aria-label={label} type="button" variant="ghost" aria-pressed={selected} onClick={onSelect}
    className="group h-auto min-h-11 min-w-0 justify-start gap-3 rounded-[calc(var(--studio-control-radius)-3px)] bg-secondary/50 px-3 py-1.5 text-left text-[13px] whitespace-normal hover:bg-secondary aria-pressed:bg-accent aria-pressed:font-semibold motion-safe:transition-colors [corner-shape:superellipse(1.35)]">
    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-card text-foreground group-aria-pressed:bg-[var(--studio-control-ink)] group-aria-pressed:text-[color:var(--studio-control-on-ink)] motion-safe:transition-[scale,color,background-color] motion-safe:group-hover:scale-105">
      {icon}
    </span>
    <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
    {selected ? <Check aria-hidden className="mr-1 ml-auto size-[19px] rounded-full bg-[var(--studio-control-accent)] p-[3px] text-[color:var(--studio-control-on-accent)]" strokeWidth={2.5} />
      : hint && <small className="mr-1 ml-auto shrink-0 text-[11px] text-muted-foreground">{hint}</small>}
  </Button>;
}
