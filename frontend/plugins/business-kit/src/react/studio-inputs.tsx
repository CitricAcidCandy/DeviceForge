import { controlProps, type ControlAttributes } from './control.ts';
import { Check, Minus, Plus } from 'lucide-react';
import { Switch } from 'radix-ui';
import { hostUi } from '@deviceforge/plugin-sdk';

interface ControlProps extends ControlAttributes {
  label: string;
  disabled?: boolean;
}

export function WorkbenchSwitch({ label, checked, onChange, disabled, ...attrs }: ControlProps & {
  checked: boolean;
  onChange(checked: boolean): void;
}) {
  return <Switch.Root {...controlProps(attrs, label)} className="studio-switch" checked={checked} disabled={disabled}
    aria-label={label} onCheckedChange={onChange}>
    <Switch.Thumb>{checked ? <Check aria-hidden size={14} /> : <Minus aria-hidden size={14} />}</Switch.Thumb>
  </Switch.Root>;
}

interface IntegerProps extends ControlProps {
  min: number;
  max: number;
  value: number;
  unit?: string;
  onChange(value: number): void;
}

/** 整数步进器，边界按钮不循环。 */
export function WorkbenchStepper({ label, min, max, value, unit, disabled, onChange, ...attrs }: IntegerProps) {
  const { Button } = hostUi();
  return <div {...controlProps(attrs, label)} className="studio-stepper" role="group" aria-label={label}>
    <Button type="button" variant="ghost" size="icon-sm" aria-label={`减少${label}`}
      disabled={disabled || value <= min} onClick={() => onChange(value - 1)}><Minus /></Button>
    <output aria-label={label}>{value}{unit && <small>{unit}</small>}</output>
    <Button type="button" variant="ghost" size="icon-sm" aria-label={`增加${label}`}
      disabled={disabled || value >= max} onClick={() => onChange(value + 1)}><Plus /></Button>
  </div>;
}

/** 原生范围输入保留方向键和 Home / End；刻度只负责视觉反馈。 */
export function WorkbenchRuler({ label, min, max, value, unit = '', disabled, onChange, ...attrs }: IntegerProps) {
  const progress = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0;
  return <div className="studio-ruler">
    <span>{label}</span><output>{value}{unit}</output>
    <span className="studio-scale">
      <span aria-hidden className="studio-scale-fill" style={{ width: progress * 100 + '%' }} />
      <input {...controlProps(attrs, label)} type="range" aria-label={label} aria-valuetext={value + unit} min={min} max={max}
        value={value} disabled={disabled || max <= min} onChange={event => onChange(event.currentTarget.valueAsNumber)} />
    </span>
  </div>;
}
