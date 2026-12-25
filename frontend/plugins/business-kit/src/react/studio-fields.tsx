import { controlProps, type ControlAttributes } from './control.ts';
import { useId, useState, type ComponentProps, type ReactNode } from 'react';
import { Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { hostUi } from '@deviceforge/plugin-sdk';

type ButtonProps = ControlAttributes & Omit<ComponentProps<ReturnType<typeof hostUi>['Button']>, 'variant' | 'asChild' | 'size'>;

export function WorkbenchButton({ tone = 'primary', shape = 'pill', icon, busy, children, className, disabled, type = 'button', ...props }:
  ButtonProps & { tone?: 'primary' | 'secondary' | 'quiet' | 'danger'; shape?: 'pill' | 'link' | 'stub' | 'leaf'; icon?: ReactNode; busy?: boolean }) {
  const { Button, cn } = hostUi();
  const needsSymbol = shape === 'link' || shape === 'stub';
  const outline = tone === 'quiet' || (needsSymbol && !icon) ? 'pill' : shape;
  return <Button {...props} {...controlProps(props, props['aria-label'] ?? children)} type={type} variant="ghost" disabled={!!disabled || !!busy} aria-busy={busy}
    className={cn('studio-action-button', className)} data-tone={tone} data-shape={outline}>
    {(busy || icon) && <span aria-hidden className="studio-action-symbol">
      {busy ? <LoaderCircle className="motion-safe:animate-spin" /> : icon}
    </span>}
    <span>{children}</span>
  </Button>;
}

export function WorkbenchIconButton({ label, children, className, shape = 'circle', ...props }:
  ButtonProps & { label: string; shape?: 'circle' | 'bloom' | 'pin' }) {
  const { Button, cn } = hostUi();
  return <Button type="button" title={label} {...props} variant="ghost" size="icon"
    data-shape={shape} {...controlProps(props, props['aria-label'] ?? label)} aria-label={props['aria-label'] ?? label} className={cn('studio-icon-button', className)}>{children}</Button>;
}

interface FieldProps extends ControlAttributes {
  label: string;
  hint?: string;
  error?: string;
}

function useField({ id, error, hint, 'aria-describedby': description, 'aria-invalid': invalid }:
  Pick<ComponentProps<'input'>, 'id' | 'aria-describedby' | 'aria-invalid'> & Pick<FieldProps, 'hint' | 'error'>) {
  const generated = useId();
  const fieldId = id ?? generated;
  const message = error || hint;
  const messageId = fieldId + '-message';
  return {
    props: {
      id: fieldId,
      'aria-describedby': [description, message && messageId].filter(Boolean).join(' ') || undefined,
      'aria-invalid': error ? true : invalid,
    },
    feedback: message && <small id={messageId} role={error ? 'alert' : undefined}>{message}</small>,
  };
}

type InputProps = Omit<ComponentProps<'input'>, 'type' | 'children'> & FieldProps & {
  type?: 'text' | 'email' | 'url' | 'tel' | 'number' | 'password';
  icon?: ReactNode;
  unit?: string;
  shape?: 'plain' | 'tab';
};

export function WorkbenchInput(props: InputProps) {
  const { label, icon, unit, error, hint, shape = 'plain', type = 'text', ...input } = props;
  const { Input, Label } = hostUi();
  const field = useField(props);
  const [visible, setVisible] = useState(false);
  const password = type === 'password';
  return <div data-df-search={password ? 'off' : input['data-df-search']} className="studio-field" data-shape={shape}>
    <Label htmlFor={field.props.id}>{label}{unit && <span className="sr-only">（{unit}）</span>}{input.required && <span aria-hidden>*</span>}</Label>
    <div className="studio-entry">
      {icon && <span className="studio-entry-icon" aria-hidden>{icon}</span>}
      <Input {...input} {...controlProps(input, input['aria-label'] ?? label)} {...field.props} type={password && visible ? 'text' : type} />
      {unit && <span className="studio-entry-unit">{unit}</span>}
      {password && <WorkbenchIconButton data-df-search="off" label={visible ? '隐藏密码' : '显示密码'}
        disabled={input.disabled} aria-controls={field.props.id} onClick={() => setVisible(!visible)}>
        {visible ? <EyeOff /> : <Eye />}
      </WorkbenchIconButton>}
    </div>
    {field.feedback}
  </div>;
}

export function WorkbenchTextarea(props: FieldProps & Omit<ComponentProps<'textarea'>, 'value' | 'defaultValue'> & {
  value: string; shape?: 'plain' | 'pocket';
}) {
  const { label, hint, error, shape = 'plain', ...input } = props;
  const { Textarea, Label } = hostUi();
  const field = useField(props);
  return <div data-df-search={input['data-df-search']} className="studio-field">
    <Label htmlFor={field.props.id}>{label}{input.required && <span aria-hidden>*</span>}</Label>
    <div className="studio-entry studio-memo" data-shape={input.maxLength != null ? shape : 'plain'}>
      <Textarea {...input} {...controlProps(input, input['aria-label'] ?? label)} {...field.props} />
      {input.maxLength != null && <small>{input.value.length} / {input.maxLength}</small>}
    </div>
    {field.feedback}
  </div>;
}
