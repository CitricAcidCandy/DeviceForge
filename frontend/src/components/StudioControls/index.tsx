import { controlProps, searchName, type ControlAttributes } from '../../../plugins/business-kit/src/react/control.ts';
import type { ComponentProps, ReactNode } from 'react';
import { feedback, Pressable } from '../Pressable/index.tsx';
import { actionFace } from '../../../plugins/business-kit/src/react/action-face.tsx';

const icons = {
  close: 'M6 6L18 18M6 18L18 6',
  down: 'M5 9L12 16L19 9',
  pulse: 'M2 12H7L10 4L14 20L17 12H22',
  check: 'M4 12L10 18L20 6',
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

export function StudioCheck(props: Omit<ComponentProps<'input'>, 'type' | 'className'>) {
  return <span className="relative inline-grid size-5 shrink-0 place-items-center">
    <input {...props} type="checkbox" className="peer absolute inset-0 size-full cursor-pointer appearance-none rounded-md [corner-shape:squircle] border border-[var(--text-muted)] bg-[var(--surface-card)] checked:border-[var(--studio-control-ink)] checked:bg-[var(--studio-control-ink)] enabled:hover:ring-2 enabled:hover:ring-[var(--ring)]/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] enabled:active:opacity-75 disabled:cursor-not-allowed disabled:opacity-50 motion-safe:transition-colors forced-colors:appearance-auto" />
    <span className="pointer-events-none relative hidden text-[color:var(--studio-control-on-ink)] peer-checked:inline-flex forced-colors:invisible"><StudioIcon name="check" /></span>
  </span>;
}

/** 不依赖全局 hostUi 注入，供独立挂载的面板与内置工具共用。 */
export function StudioCommand({ children, className = '', tone = 'secondary', shape = 'pill', icon, ...props }:
  ComponentProps<'button'> & { tone?: 'primary' | 'secondary' | 'quiet' | 'danger'; shape?: Parameters<typeof actionFace>[0]; icon?: ReactNode }) {
  return <Pressable type="button" {...props} data-tone={tone} data-density="compact"
    className={`studio-action-button inline-flex shrink-0 items-center justify-center text-[13px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] enabled:active:opacity-75 disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    {...actionFace(tone === 'quiet' ? 'pill' : shape, icon, children)} />;
}

export function StudioTool({ variant = 'quiet', className = '', ...props }:
  ComponentProps<'button'> & { variant?: 'quiet' | 'chrome' | 'row' | 'handle' | 'icon' }) {
  const look = {
    quiet: 'inline-flex items-center justify-center gap-2 min-h-8 px-2 text-[13px] font-medium rounded-lg hover:bg-[var(--studio-selected)]',
    chrome: 'shrink-0 rounded-lg px-2 py-1.5 text-[13px] hover:bg-[var(--studio-divider)] hover:text-[color:var(--studio-lime)]',
    row: 'w-full text-left enabled:hover:bg-[var(--surface-hover)] aria-pressed:bg-[var(--studio-selected)] focus-visible:-outline-offset-2!',
    handle: 'touch-none select-none',
    icon: 'inline-grid size-8 shrink-0 place-items-center rounded-full text-[color:var(--text-muted)] hover:bg-[var(--studio-action-soft)] hover:text-[color:var(--destructive)]',
  }[variant];
  return <Pressable type="button" {...props} className={`${feedback.choice} ${look} disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[var(--ring)] ${className}`} />;
}

const entry = 'min-w-0 min-h-9 rounded-xl [corner-shape:squircle] border border-[var(--hairline)] bg-[var(--surface-chrome)] px-3 py-1.5 text-[13px] text-[color:var(--foreground)] enabled:hover:border-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-50 motion-safe:transition-colors';
export function StudioInput({ className = '', ...props }: ComponentProps<'input'>) {
  return <input {...props} className={`${entry} ${className}`} />;
}
export function StudioTextarea({ className = '', ...props }: ComponentProps<'textarea'>) {
  return <textarea {...props} className={`${entry} resize-y leading-relaxed ${className}`} />;
}
export function StudioSelect({ className = '', chrome, ...props }: ComponentProps<'select'> & { chrome?: boolean }) {
  return <span className={`relative inline-flex min-w-0 max-w-full items-center ${className}`}>
    <select {...props} className={`${entry} w-full cursor-pointer appearance-none truncate pr-9! forced-colors:appearance-auto ${chrome ? 'bg-[var(--studio-divider)]! text-[color:var(--studio-white)]! border-transparent!' : ''}`} />
    <span className="pointer-events-none absolute right-2 inline-grid size-5 place-items-center rounded-full bg-[var(--studio-control-ink)] text-[color:var(--studio-control-on-ink)] forced-colors:hidden"><StudioIcon name="down" size={13} /></span>
  </span>;
}

/** 标题与状态共享一片连续肩线。曲线分三段，两端水平且曲率为零。 */
export function StudioSignalTitle({ id, title, status, online, icon, compact = false }: {
  id: string; title: string; status: string; online: boolean; icon: ReactNode; compact?: boolean;
}) {
  return <div className="studio-signal-title" data-compact={compact}>
    <svg aria-hidden="true" viewBox="0 0 76 54" preserveAspectRatio="none" className="studio-shoulder">
      <path fill="currentColor" d="M0 0V54C16 54 24 54 30 45C36 36 40 18 46 9C52 0 60 0 76 0Z" />
    </svg>
    <h1 id={id} className="flex items-center gap-2 text-[17px] font-semibold">
      <span className="text-[color:var(--studio-lime)]">{icon}</span>{title}
    </h1>
    <span role="status" className="flex items-center gap-2 text-xs">
      <span aria-hidden="true" className={`${online ? 'bg-[var(--studio-lime)]' : 'bg-[var(--studio-muted)]'} size-2 rounded-full motion-safe:transition-colors`} />{status}
    </span>
  </div>;
}

export function StudioSequence({ value, selected }: { value: number; selected: boolean }) {
  return <span className="studio-sequence" data-selected={selected}>
    <span>#{value}</span>
  </span>;
}

/** 静止的示波标识，仅用于尚无采样的状态，不模拟实时信号。 */
export function StudioIdleTrace() {
  return <svg aria-hidden="true" className="w-44 max-w-full text-[color:var(--text-muted)]" viewBox="0 0 180 64" fill="none">
    <path d="M3 32H177" stroke="currentColor" strokeDasharray="2 5" strokeWidth="2" />
    <path d="M90 2C114 2 121 9 121 32S114 62 90 62S59 55 59 32S66 2 90 2Z" fill="var(--studio-black)" />
    <path d="M68 32H80L86 19L94 45L100 32H112" stroke="var(--studio-lime)" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
  </svg>;
}

/** 用同一条轨道关联当前对象和它的快捷操作，长名称优先占用轨道空间。 */
export function StudioFocusStrip({ label, icon, children }: { label: string; icon: ReactNode; children: ReactNode }) {
  return <div className="studio-focus-strip">
    <span className="studio-focus-mark">{icon}</span>
    <strong className="min-w-0 truncate text-sm" title={label}>{label}</strong>
    <span aria-hidden="true" className="studio-trace-line" />
    {children}
  </div>;
}

export function StudioChoiceRow({ selected, children }: { selected: boolean; children: ReactNode }) {
  return <article data-selected={selected} className="studio-choice-row flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 motion-safe:transition-colors">{children}</article>;
}

/** 有序队列：序号、相邻连接和删除动作由组件绘制，顺序与选择权留给调用方。 */
export function StudioQueue({ title, count, compact, expanded, onToggle, tools, children, action }: {
  title: string; count: number; compact: boolean; expanded: boolean; onToggle: () => void;
  tools?: ReactNode; children: ReactNode; action: ReactNode;
}) {
  const heading = <><StudioIcon name="layers" size={19} />{title}
    <span className="studio-queue-count">{String(count).padStart(2, '0')}</span></>;
  return <aside className="studio-queue" data-compact={compact} aria-label={title}>
    <div className="flex items-center gap-1">
      {compact ? <StudioTool aria-expanded={expanded} onClick={onToggle}>{heading}
        <span className={expanded ? '' : 'rotate-180'}><StudioIcon name="down" /></span>
      </StudioTool> : <h3 className="mr-auto flex items-center gap-2 text-base font-semibold">{heading}</h3>}
      {tools}
    </div>
    {(!compact || expanded) && <div className="studio-queue-body">{children}</div>}
    {action}
  </aside>;
}

export function StudioSelectionItem({ index, label, onRemove }: { index: number; label: string; onRemove: () => void }) {
  return <div className="studio-queue-item">
    <span className="studio-queue-pin">{String(index + 1).padStart(2, '0')}</span>
    <div className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-xl [corner-shape:squircle] bg-[var(--surface-card)] py-2 pl-4 pr-2">
      <span className="min-w-0 flex-1 break-all text-[13px] font-semibold">{label}</span>
      <StudioTool variant="icon" aria-label={`移除 ${label}`} onClick={onRemove}><StudioIcon name="close" /></StudioTool>
    </div>
  </div>;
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
  return <Pressable type="button" {...props} className={`${feedback.choice} inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-xl [corner-shape:squircle] bg-[var(--studio-control-ink)] px-4 py-2 text-sm font-semibold text-[color:var(--studio-control-on-ink)] enabled:hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-50 ${className}`}>{children}</Pressable>;
}
