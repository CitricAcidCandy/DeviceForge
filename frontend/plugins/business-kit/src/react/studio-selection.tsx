import { controlProps, type ControlAttributes } from './control.ts';
import { useRef, useState } from 'react';
import { Check, Hash, X } from 'lucide-react';
import { RadioGroup } from 'radix-ui';
import { hostUi } from '@deviceforge/plugin-sdk';

interface Choice extends ControlAttributes {
  value: string;
  label: string;
  disabled?: boolean;
}
interface Choices extends ControlAttributes {
  label: string;
  options: readonly Choice[];
  disabled?: boolean;
}
interface MultiValue extends ControlAttributes {
  label: string;
  value: readonly string[];
  onChange(next: string[]): void;
  disabled?: boolean;
}

export function WorkbenchFilters({ label, options, value, onChange, disabled, ...attrs }: Choices & MultiValue) {
  const { Button } = hostUi();
  return <div {...controlProps(attrs, label)} role="group" aria-label={label} className="studio-filters">
    {options.map(item => {
      const active = value.includes(item.value);
      return <Button {...controlProps(item, item.label)} key={item.value} type="button" variant="ghost" size="sm" aria-pressed={active}
        disabled={disabled || item.disabled}
        onClick={() => onChange(active ? value.filter(v => v !== item.value) : [...value, item.value])}>
        <Check aria-hidden />{item.label}
      </Button>;
    })}
  </div>;
}

export function WorkbenchRadio({ label, options, value, onChange, disabled, ...attrs }: Choices & {
  value: string;
  onChange(next: string): void;
}) {
  return <RadioGroup.Root {...controlProps(attrs, label)} aria-label={label} className="studio-radio" value={value}
    onValueChange={onChange} disabled={!!disabled}>
    {options.map(item => <RadioGroup.Item {...controlProps(item, item.label)} key={item.value} value={item.value} disabled={!!item.disabled}>
      <span aria-hidden><RadioGroup.Indicator /></span>{item.label}
    </RadioGroup.Item>)}
  </RadioGroup.Root>;
}

/** 回车提交；输入法组词时不截获回车，重复值不重复插入。 */
export function WorkbenchTagInput({ label, value, onChange, disabled, placeholder = '输入后回车', ...attrs }:
  MultiValue & { placeholder?: string }) {
  const [draft, setDraft] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const { Button } = hostUi();
  function remove(index: number) {
    onChange(value.filter((_, i) => i !== index));
    field.current?.focus();
  }
  return <div className="studio-tags">
    {value.map((tag, i) => <span data-df-search="off" key={tag}><Hash size={13} aria-hidden />{tag}
      <Button type="button" variant="ghost" size="icon-xs" aria-label={`移除 ${tag}`}
        disabled={disabled} onClick={() => remove(i)}><X aria-hidden /></Button>
    </span>)}
    <input {...controlProps(attrs, label)} ref={field} aria-label={label} placeholder={placeholder} disabled={disabled} value={draft}
      onChange={event => setDraft(event.currentTarget.value)} onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === 'Backspace' && !draft && value.length && !event.repeat) remove(value.length - 1);
        if (event.key !== 'Enter') return;
        event.preventDefault();
        const tag = draft.trim();
        if (tag && !value.includes(tag)) onChange([...value, tag]);
        setDraft('');
      }} />
  </div>;
}
