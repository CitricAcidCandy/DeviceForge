import { controlProps, searchName, type ControlAttributes } from '../../../plugins/business-kit/src/react/control.ts';
import type { ComponentProps, ReactNode } from 'react';
import { feedback, Pressable } from '../Pressable/index.tsx';

const icons = {
  browser: 'M2 4H22V17H2ZM12 17V21M8 21H16',
  server: 'M3 3H21V10H3ZM3 14H21V21H3ZM7 6.5H8M7 17.5H8',
  search: 'M20 20L16 16M18 10.5A7.5 7.5 0 1 1 3 10.5A7.5 7.5 0 1 1 18 10.5',
  refresh: 'M20 10A8 8 0 1 0 19 16M20 4V10H14',
  play: 'M6 4L19 12L6 20Z',
  error: 'M12 7V13M12 17H12.01M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12',
  pending: 'M12 6V12L16 14M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12',
  arrow: 'M4 12H20M14 6L20 12L14 18',
  layers: 'M2 7L12 2L22 7L12 12ZM2 12L12 17L22 12M2 17L12 22L22 17',
};
export function StudioIcon({ name, size = 15 }: { name: keyof typeof icons; size?: number }) {
  return <svg aria-hidden="true" className="shrink-0" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

const tagTones = {
  blue: 'bg-[var(--studio-tag-blue-bg,#e6f2fc)] text-[color:var(--studio-tag-blue-ink,#235c86)]',
  violet: 'bg-[var(--studio-tag-violet-bg,#f0ebfa)] text-[color:var(--studio-tag-violet-ink,#66409b)]',
  neutral: 'bg-[var(--muted)] text-[color:var(--text-muted)]',
};

export function StudioTag({ children, tone = 'neutral', icon }: {
  children: ReactNode; tone?: keyof typeof tagTones; icon?: ReactNode;
}) {
  return <span data-slot="studio-tag" className={`${tagTones[tone]} inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[2px] px-1.5 py-px text-[11px] font-medium leading-[18px]`}>{icon}{children}</span>;
}

const statusTones = {
  neutral: 'text-[color:var(--text-muted)]', success: 'text-[color:var(--success)]',
  warning: 'text-[color:var(--warning)]', error: 'text-[color:var(--destructive)]',
};
export function StudioStatus({ children, tone }: { children: ReactNode; tone: keyof typeof statusTones }) {
  return <span data-slot="studio-status" className={`${statusTones[tone]} inline-flex shrink-0 items-center gap-1.5 text-xs font-medium`}>
    <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />{children}
  </span>;
}

/** 一级导航。预留粗体所需宽度，切换时相邻项位置保持不变。 */
export function StudioTab({ children, className = '', ...props }: ComponentProps<'button'>) {
  return <button type="button" {...props} data-slot="studio-tab" data-label={typeof children === 'string' ? children : undefined} className={`${feedback.choice} relative isolate inline-grid before:invisible before:col-start-1 before:row-start-1 before:text-xl before:font-bold before:content-[attr(data-label)] h-9 shrink-0 place-items-center whitespace-nowrap text-[color:var(--studio-legend)] hover:text-[color:var(--studio-black)] ${className}`}>
    <span className={`transition-[color,font-size] duration-150 ${props['aria-pressed'] === true ? 'relative text-xl font-bold text-[color:var(--studio-black)] before:absolute before:inset-x-0 before:bottom-1.5 before:-z-10 before:h-2 before:bg-[var(--studio-lime)]' : 'text-[15px] font-medium'} col-start-1 row-start-1 leading-9`}>{children}</span>
  </button>;
}

/** 市场与插件共用斜切分界，命中区和可见区域一致。 */
export const studioSegmentClass = [
  feedback.choice,
  'relative inline-flex h-8 flex-none items-center justify-center gap-1.5 whitespace-nowrap rounded-none border-0 px-4 py-0 text-[13px] font-semibold',
  'first:pl-3 last:pr-3 [&:not(:first-child)]:-ml-2',
  'first:[clip-path:polygon(0_0,100%_0,calc(100%_-_11px)_100%,0_100%)]',
  '[&:not(:first-child):not(:last-child)]:[clip-path:polygon(11px_0,100%_0,calc(100%_-_11px)_100%,0_100%)]',
  'last:[clip-path:polygon(11px_0,100%_0,100%_100%,0_100%)] only:[clip-path:none]',
  'bg-[var(--studio-action-soft)] text-[color:var(--text-strong)] hover:bg-[var(--studio-selected)] disabled:cursor-not-allowed disabled:opacity-50',
  'data-[state=active]:bg-[var(--studio-control-ink)] data-[state=active]:text-[color:var(--studio-control-on-ink)]',
  'focus-visible:ring-0 focus-visible:after:absolute focus-visible:after:inset-x-4 focus-visible:after:bottom-0.5 focus-visible:after:h-0.5 focus-visible:after:bg-current',
].join(' ');

export function StudioCount({ children, active }: { children: ReactNode; active: boolean }) {
  return <span className={`${active ? 'bg-white/15' : 'bg-[var(--studio-white)]'} min-w-5 rounded-[2px] px-1 text-center font-mono text-xs font-medium leading-[18px] tabular-nums`}>{children}</span>;
}

export function StudioSegments<Value extends string>({ label, options, value, onChange, roomy = false, ...attrs }: ControlAttributes & {
  roomy?: boolean;
  label: string; options: readonly (ControlAttributes & { value: Value; disabled?: boolean; label: string; count?: number | undefined })[]; value: Value; onChange: (value: Value) => void;
}) {
  return <div {...controlProps(attrs, label)} data-slot="studio-segments" role="group" aria-label={label} className={roomy ? 'flex w-full max-w-[310px] overflow-x-auto' : 'inline-flex max-w-full overflow-x-auto'}>
    {options.map(option => <button {...controlProps(option, option.label)} key={option.value} type="button" disabled={option.disabled} aria-pressed={value === option.value}
      data-state={value === option.value ? 'active' : 'inactive'} className={`${studioSegmentClass} ${roomy ? 'grow! basis-0! min-w-max' : ''}`} onClick={() => onChange(option.value)}>
      {option.label}{option.count !== undefined && <StudioCount active={value === option.value}>{option.count}</StudioCount>}
    </button>)}
  </div>;
}

export function StudioSearch({ className = '', ...props }: ControlAttributes & Omit<ComponentProps<'input'>, 'type'>) {
  return <label data-slot="studio-search" className={`motion-safe:transition-[box-shadow,color,background-color] motion-safe:duration-150 hover:bg-studio-selected focus-within:bg-card focus-within:text-foreground flex min-h-9 min-w-0 items-center gap-2 rounded-lg bg-[var(--surface-chrome)] px-3 text-[color:var(--text-muted)] focus-within:ring-2 focus-within:ring-[var(--ring)] ${className}`}>
    <StudioIcon name="search" size={16} />
    <input type="search" {...props} {...controlProps(props, searchName(props))} aria-label={searchName(props)} className="min-w-0 flex-1 bg-transparent py-1.5 outline-none text-[13px] text-[color:var(--foreground)] placeholder:text-[color:var(--text-muted)]" />
  </label>;
}

export function StudioPrimaryButton({ children, className = '', ...props }: ComponentProps<'button'>) {
  return <Pressable type="button" {...props} className={`inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-[var(--studio-black)] px-4 py-2 text-sm font-semibold text-[color:var(--studio-white)] hover:bg-[var(--studio-navigation)] disabled:cursor-not-allowed disabled:opacity-50 ${className}`}>{children}</Pressable>;
}
