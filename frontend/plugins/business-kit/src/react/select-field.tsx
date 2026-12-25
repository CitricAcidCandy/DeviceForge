import { controlProps, type ControlAttributes } from './control.ts';
import { useId } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';

export interface SelectFieldOption {
  readonly value: string;
  readonly label: ReactNode;
  readonly disabled?: boolean;
}
export type SelectFieldProps = ControlAttributes & Omit<ComponentProps<ReturnType<typeof hostUi>['Select']>, 'children'> & {
  readonly options: readonly SelectFieldOption[];
  readonly id?: string;
  readonly label?: ReactNode;
  readonly placeholder?: string;
  readonly hint?: string;
  readonly error?: string;
  readonly className?: string;
  readonly triggerClassName?: string;
  readonly appearance?: 'studio';
  readonly 'aria-labelledby'?: string;
  readonly 'aria-label'?: string;
  readonly 'aria-describedby'?: string;
  readonly 'aria-invalid'?: boolean;
};
export function SelectField({
  options, id, label, placeholder = '请选择', hint, error, className, triggerClassName, appearance,
  'aria-label': ariaLabel, 'aria-labelledby': labelledBy, 'aria-describedby': describedBy, 'aria-invalid': ariaInvalid, ...props
}: SelectFieldProps) {
  const { Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, cn } = hostUi();
  const generatedId = useId(), controlId = id ?? generatedId;
  const description = [describedBy, hint ? `${controlId}-hint` : null, error ? `${controlId}-error` : null]
    .filter(Boolean).join(' ');
  return <div className={cn('grid min-w-0 gap-2', appearance === 'studio' && 'studio-field', className)}>
    {label !== undefined && <Label htmlFor={controlId}>{label}{props.required && <span aria-hidden="true" className="text-destructive"> *</span>}</Label>}
    <Select {...props}>
      <SelectTrigger {...controlProps(props, label ?? ariaLabel ?? placeholder)} id={controlId} className={cn('w-full min-w-0', triggerClassName)}
        aria-labelledby={labelledBy}
          aria-label={ariaLabel ?? (labelledBy || label != null ? undefined : props['data-df-title'] || placeholder)} aria-describedby={description || undefined}
        aria-invalid={error ? true : ariaInvalid} aria-required={props.required}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent data-df-search={props['data-df-search']} position="popper" align="start" className={appearance === 'studio' ? 'studio-field-menu studio-soft-surface' : ''}>
        {options.map((option) => <SelectItem key={option.value} value={option.value}
          disabled={option.disabled ?? false}>{option.label}</SelectItem>)}
      </SelectContent>
    </Select>
    {hint && <small id={`${controlId}-hint`} className="text-xs text-muted-foreground">{hint}</small>}
    {error && <small id={`${controlId}-error`} role="alert" className="text-xs text-destructive">{error}</small>}
  </div>;
}
