import { searchName, controlProps, type ControlAttributes } from './control.ts';
import type { ComponentProps, ComponentType } from 'react';
import { Search, X } from 'lucide-react';
import { hostUi } from '@deviceforge/plugin-sdk';

// 宿主和插件共用同一组实现，不引入业务请求、编辑器或插件页面。
export { WorkbenchIconRail } from './icon-rail.tsx';
export { WorkbenchChoiceCard } from './choice-card.tsx';
export { WorkbenchFeatureCard } from './feature-card.tsx';
export { WorkbenchRuler, WorkbenchStepper, WorkbenchSwitch } from './studio-inputs.tsx';
export { WorkbenchButton, WorkbenchIconButton, WorkbenchInput, WorkbenchTextarea } from './studio-fields.tsx';
export { WorkbenchFilters, WorkbenchRadio, WorkbenchTagInput } from './studio-selection.tsx';
export { WorkbenchBreadcrumbs, WorkbenchPagination, WorkbenchSplitButton } from './studio-navigation.tsx';
export {
  WorkbenchDisclosure, WorkbenchMeter, WorkbenchNotice, WorkbenchProgressRing, WorkbenchShortcut, WorkbenchTimeline,
} from './studio-feedback.tsx';
export { SelectField as WorkbenchSelect } from './select-field.tsx';

export { controlAttributes, type ControlAttributes, type ControlMetadata } from './control.ts';

type SearchProps = ControlAttributes & Omit<ComponentProps<'input'>, 'type'>;

export function WorkbenchSearch({ className = '', onClear, clearLabel = '清空搜索', appearance, ...props }:
  SearchProps & { appearance?: 'studio'; onClear?: () => void; clearLabel?: string }) {
  const { StudioSearch, Button } = hostUi() as ReturnType<typeof hostUi> & { StudioSearch?: ComponentType<SearchProps> };
  const name = searchName(props);
  const fieldProps = { ...props, ...controlProps(props, name), 'aria-label': name };
  const clearable = !!onClear && !!props.value;
  const field = clearable ? 'pr-10! [&_input::-webkit-search-cancel-button]:hidden' : '';
  return <div className={`relative min-w-0 ${appearance === 'studio' ? 'studio-search-field' : ''} ${className}`}>
    {StudioSearch ? <StudioSearch {...fieldProps} className={field} /> :
      <label className={`flex min-h-9 items-center gap-2 rounded-lg bg-studio-action-soft px-3 focus-within:ring-2 focus-within:ring-ring ${field}`}>
        <Search aria-hidden className="size-4 shrink-0 text-body" />
        <input {...fieldProps} type="search" className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none" />
      </label>}
    {clearable && <Button type="button" size="icon" variant="ghost" disabled={props.disabled}
      data-df-search="off" aria-label={clearLabel} className="absolute top-1/2 right-1 size-7 -translate-y-1/2"
      onClick={event => { event.currentTarget.parentElement?.querySelector('input')?.focus(); onClear(); }}>
      <X aria-hidden className="size-4" />
    </Button>}
  </div>;
}

interface SegmentsProps extends ControlAttributes {
  label: string;
  options: readonly (ControlAttributes & { value: string; disabled?: boolean; label: string; count?: number })[];
  value: string;
  onChange(value: string): void;
}

export function WorkbenchSegments({ variant, ...props }: SegmentsProps & { variant?: 'default' | 'pill' }) {
  const { StudioSegments, Button } = hostUi() as ReturnType<typeof hostUi> & {
    StudioSegments?: ComponentType<SegmentsProps>;
  };
  const pill = variant === 'pill';
  if (!pill && StudioSegments) return <StudioSegments {...props} onChange={value=>{
    if (!props.options.find(option=>option.value===value)?.disabled) props.onChange(value);
  }} />;
  return <div {...controlProps(props, props.label)} role="group" aria-label={props.label} className={pill
    ? 'flex max-w-full gap-1 overflow-x-auto p-1 [scrollbar-width:thin]'
    : 'flex flex-wrap gap-1'}>
    {props.options.map(option => <Button {...controlProps(option, option.label)} key={option.value} type="button" size="sm" variant="ghost"
      disabled={option.disabled} aria-pressed={props.value === option.value} className={pill
        ? 'rounded-full [corner-shape:round] text-muted-foreground hover:bg-secondary aria-pressed:bg-accent aria-pressed:text-foreground aria-pressed:font-semibold motion-safe:transition-colors'
        : 'aria-pressed:bg-studio-black aria-pressed:text-studio-white'}
      onClick={() => props.onChange(option.value)}>{option.label}{option.count!==undefined && ' '+option.count}</Button>)}
  </div>;
}
