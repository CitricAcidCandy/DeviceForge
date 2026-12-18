import { useId } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';

export function CollectionField({ label, unit, value, onChange, title, ...input }: {
  readonly label: string;
  readonly unit: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly min: number;
  readonly max: number;
  readonly title?: string;
  readonly disabled?: boolean;
}) {
  const ui = hostUi(), id = useId();
  return <div className="flex min-w-0 items-center gap-2" title={title}>
    <ui.Label htmlFor={id} className="text-[13px] text-muted-foreground">
      {label}<span className="sr-only">（{unit}）</span>
    </ui.Label>
    <div className="flex h-9 items-center gap-1 rounded-lg bg-card px-2.5 shadow-xs ring-1 ring-border/50 focus-within:ring-2 focus-within:ring-ring/40">
      <input {...input} id={id} type="number" value={value} onChange={(event) => onChange(event.target.value)}
        className="w-[5ch] min-w-0 appearance-textfield bg-transparent text-sm tabular-nums outline-none [&::-webkit-inner-spin-button]:appearance-none" />
      <span className="text-xs text-muted-foreground" aria-hidden>{unit}</span>
    </div>
  </div>;
}
