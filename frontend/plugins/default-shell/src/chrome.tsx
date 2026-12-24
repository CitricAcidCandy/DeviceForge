import { useEffect, useRef, useState } from 'react';
import { useHeaderTarget, useLocationTarget } from './navigation.ts';
import type { ComponentPropsWithoutRef, ReactNode, RefObject } from 'react';
import type { ShellState } from './controller.ts';
import type { ShellConnection } from './connection.ts';
import type { ShellFacts } from './facts-rules.ts';
import { waiting } from './facts-rules.ts';
import { normalizeRoute } from './controller.ts';
import { MoreSettings } from './more-menu.tsx';
import { PageSearch } from './page-search.tsx';
import { ForgeMark, HeaderIcon, NavigationIcon } from './studio-icons.tsx';
import { SheetTrigger } from '@deviceforge/business-kit/sheet';

export { NavigationIcon };

function SidebarButton({ page, ...props }: ComponentPropsWithoutRef<'button'> & { page: ShellState['pages'][number] }) {
  const bind = useLocationTarget(`sidebar:${page.id}`, page.pluginId);
  return <button ref={bind} {...props} />;
}

export function ShellNavigationLinks({ state, compact, navigate, children, drawer = false }: {
  readonly state: ShellState;
  readonly compact: boolean;
  readonly navigate: (route: string) => void;
  readonly children?: ReactNode;
  readonly drawer?: boolean;
}) {
  const pages = state.pages.filter((page) => !page.navigation?.hidden);
  const groups = [...new Set(pages.map((page) => page.navigation?.group ?? '插件'))];
  return <nav aria-label="工作区导航" className={`min-h-0 min-w-0 flex-1 space-y-2 overflow-auto pb-3 [scrollbar-color:var(--studio-divider)_transparent] [scrollbar-width:thin] ${drawer ? 'pt-2' : 'pt-3'} ${compact ? 'px-2.5' : 'px-3'}`}>
    {groups.map((group) => <div key={group} className="border-t border-studio-divider pt-2 first:border-t-0 first:pt-0">
      <h2 title={group} className={compact ? 'sr-only' : 'truncate px-3 pb-1 text-[12px] font-medium tracking-wide text-studio-muted'}>{group}</h2>
      <div className="space-y-0.5">{pages.filter((page) => (page.navigation?.group ?? '插件') === group).map((page) =>
        <SidebarButton page={page} type="button" key={page.id} title={page.title} aria-current={normalizeRoute(page.route) === state.route ? 'page' : undefined}
          onClick={() => navigate(page.route)} className={`flex h-[42px] w-full min-w-0 items-center gap-3 rounded-lg text-left text-[14px] transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-studio-white motion-reduce:transition-none ${compact ? 'justify-center' : 'px-3'} ${normalizeRoute(page.route) === state.route ? 'bg-studio-divider text-studio-white font-semibold [&>svg]:text-studio-selected' : 'font-medium text-studio-white hover:bg-studio-divider'}`}>
          <NavigationIcon name={page.navigation?.icon} /><span className={compact ? 'sr-only' : 'min-w-0 truncate'}>{page.title}</span>
        </SidebarButton>)}</div>
    </div>)}
    {children}
  </nav>;
}

export function ShellNavigation({ state, compact, navigate, children, hidden = false }: {
  readonly state: ShellState;
  readonly compact: boolean;
  readonly navigate: (route: string) => void;
  readonly children?: ReactNode;
  readonly hidden?: boolean;
}) {
  return <aside id="workspace-sidebar" hidden={hidden} inert={hidden} aria-label="主导航区域" className={`row-span-2 min-h-0 min-w-0 flex-col bg-studio-sidebar text-studio-white ${hidden ? 'hidden' : 'flex'}`}>
    <button type="button" aria-label="设备工坊首页" onClick={() => navigate('/')} className={`flex min-h-[58px] shrink-0 items-center gap-3 text-studio-white focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-studio-lime @min-[1100px]/default-shell:min-h-[72px] ${compact ? 'justify-center px-2' : 'px-5'}`}>
      <ForgeMark />
      {!compact && <span className="min-w-0 text-left"><span className="block text-[17px] font-bold leading-5 tracking-[0.09em]">FORGE</span><span className="block text-[12px] font-medium tracking-widest text-studio-muted">设备工坊</span></span>}
    </button>
    <ShellNavigationLinks state={state} compact={compact} navigate={navigate}>{children}</ShellNavigationLinks>
  </aside>;
}

export function ShellHeader({ state, compact, focused, reduced, onCollapse, onFocus, onReduced, onRefresh, navigate, children, tools, primary, mobile = false, searchInput }: {
  readonly searchInput?: RefObject<HTMLInputElement | null>;
  readonly tools?: ReactNode;
  readonly primary?: ReactNode;
  readonly state: ShellState;
  readonly compact: boolean;
  readonly focused: boolean;
  readonly reduced: boolean;
  readonly connection: ShellConnection;
  readonly onCollapse: () => void;
  readonly onFocus: () => void;
  readonly onReduced: () => void;
  readonly onRefresh: () => void;
  readonly navigate: (route: string) => void;
  readonly children?: ReactNode;
  readonly mobile?: boolean;
}) {
  const fallbackInput = useRef<HTMLInputElement>(null);
  const navigationTrigger = <button ref={useHeaderTarget('navigation')} type="button" data-feedback="press" aria-label={mobile ? '打开导航' : compact ? '展开侧边导航' : '折叠侧边导航'}
    {...(!mobile ? { onClick: onCollapse, 'aria-controls': 'workspace-sidebar', 'aria-expanded': !compact } : {})}
    className="flex size-9 shrink-0 items-center justify-center rounded-lg text-body hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring @max-[768px]/default-shell:size-11">
    {mobile ? <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M3 6h18 M3 12h18 M3 18h18" /></svg>
      : <HeaderIcon name="sidebar" />}
  </button>;
  return <header className="col-start-2 flex min-h-[58px] min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 overflow-auto bg-card px-4 py-1.5 @min-[1100px]/default-shell:min-h-[72px] @min-[1100px]/default-shell:px-6 @max-[768px]/default-shell:gap-1.5 @max-[768px]/default-shell:px-3">
    <div className="flex min-w-0 max-w-full flex-auto flex-wrap items-center gap-x-4 gap-y-1 @max-[768px]/default-shell:gap-1.5">
      <div className="flex min-w-0 max-w-full items-center gap-2 has-[[data-surface-toolbar]]:grow">
        {mobile ? <SheetTrigger asChild>{navigationTrigger}</SheetTrigger> : !focused && navigationTrigger}
        <h1 aria-current="page" title={state.current?.page.title} className="max-w-[38cqw] truncate text-[19px] font-semibold tracking-tight @min-[1100px]/default-shell:text-[21px]">{state.current?.page.title ?? '工作区'}</h1>
        <div data-surface-floating-outlet="" className="flex h-9 w-0 min-w-9 flex-1 items-center gap-1 overflow-x-auto empty:hidden [&_[role=toolbar]]:flex-nowrap" />
      </div>
      {children}
    </div>
    <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2 text-[14px] text-body @max-[768px]/default-shell:gap-px @max-[768px]/default-shell:[&>button]:min-h-11 @max-[768px]/default-shell:[&>button]:min-w-11">
      {!mobile && <PageSearch input={searchInput ?? fallbackInput} pages={state.pages} navigate={navigate} />}
      {tools}
      <button ref={useHeaderTarget('focus')} type="button" data-feedback="press" onClick={onFocus} aria-pressed={focused} title={focused ? '退出专注' : '专注'} className="flex h-[38px] min-w-[84px] items-center justify-center gap-2 rounded-lg bg-studio-action-soft px-3 font-medium hover:bg-studio-selected aria-pressed:bg-studio-selected aria-pressed:text-ink focus-visible:ring-2 focus-visible:ring-ring">
        <HeaderIcon name="focus" />
        {focused ? '退出专注' : '专注'}</button>
      <MoreSettings reduced={reduced} onReduced={onReduced} onRefresh={onRefresh} navigate={navigate} />
      {primary}
    </div>
  </header>;
}

export function ShellStatus({ state, connection, children, facts = { endpoint: waiting<string>(), plugins: waiting<number>() } }: {
  readonly state: ShellState; readonly connection: ShellConnection; readonly facts?: ShellFacts;
  readonly children?: ReactNode;
}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return <footer data-workbench-status aria-label="运行状态" className="col-span-2 flex min-h-[30px] min-w-0 flex-wrap items-center gap-x-5 gap-y-1 overflow-auto border-t border-hairline bg-surface-chrome py-px pr-24 pl-4 text-[12px] text-body">
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <span role="status" title={connection.error ?? connection.text} className="flex items-center gap-2">
        <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${connection.state === 'connected' ? 'bg-success-dot' : connection.state === 'failed' ? 'bg-destructive' : 'bg-ghost'}`} />
        {connection.text}
      </span>
      {facts.endpoint.value && <span className="max-w-64 truncate font-mono @max-[640px]/default-shell:sr-only" title={facts.endpoint.error ?? facts.endpoint.value}>
        {new URL(facts.endpoint.value).host}{facts.endpoint.state !== 'confirmed' ? '（旧观测）' : ''}
      </span>}
      <span title={facts.plugins.error ?? undefined}>
        {facts.plugins.value === null ? '插件状态未确认' : facts.plugins.state === 'confirmed'
          ? `插件 ${facts.plugins.value} 已加载` : `插件 ${facts.plugins.value}（旧观测）`}
      </span>
      <span className="@max-[900px]/default-shell:sr-only">页面 {state.pages.length}</span>
    </div>
    {children}
    <div className="ml-auto flex min-w-0 items-center gap-3">{connection.logId && <span className="min-w-0 max-w-80 truncate font-mono @max-[900px]/default-shell:sr-only" title={connection.logId}>日志 {connection.logId}</span>}<time className="shrink-0 font-mono">{new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(now)}</time></div>
  </footer>;
}
