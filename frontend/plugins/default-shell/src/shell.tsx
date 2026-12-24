import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { presentView, resolvePresentation, ShellHost } from './navigation.ts';
import type { HostContext, SurfaceRef } from '@deviceforge/plugin-sdk';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@deviceforge/business-kit/sheet';
import type { ShellController } from './controller.ts';
import type { MountPool } from './mount-pool.ts';
import { normalizeRoute } from './controller.ts';
import { instancesIn, tabTitles } from './layout.ts';
import { ViewFrame, LayoutNode, FloatingView, titleFor } from './view.tsx';
import { ChromeAddons } from './addons.tsx';
import { WorkspacePanels } from './workspace-panels.tsx';
import { StorageStatus } from './storage.tsx';
import { ShellHeader, ShellNavigation, ShellNavigationLinks, ShellStatus } from './chrome.tsx';
import { useShellConnection } from './connection.ts';
import { useShellFacts } from './use-facts.ts';
export function Shell({ context, controller, pool, panels }: {
  readonly panels?: SurfaceRef | undefined;
  readonly context: HostContext; readonly controller: ShellController; readonly pool: MountPool;
}) {
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot);
  const root = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState<boolean | null>(null);
  const [mobile, setMobile] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const invoke = (event: Event) => {
      if (!('detail' in event) || typeof event.detail !== 'string') return;
      const action = event.detail;
      if (action === 'focus') setFocused((value) => !value);
      else if (action === 'search' && searchInput.current) {
        searchInput.current.focus();
        searchInput.current.select();
      } else return;
      event.preventDefault();
    };
    element.addEventListener('deviceforge:shell-action', invoke);
    return () => element.removeEventListener('deviceforge:shell-action', invoke);
  }, []);
  const [reduced, setReduced] = useState(false);
  useLayoutEffect(() => {
    const view = root.current?.ownerDocument.defaultView;
    if (view) view.dispatchEvent(new view.Event('deviceforge:motionchange'));
  }, [reduced]);
  const connection = useShellConnection(context);
  const facts = useShellFacts(context);
  const connectionState = connection.snapshot;
  useSyncExternalStore(pool.subscribe, pool.revision, pool.revision);
  useLayoutEffect(() => {
    const element = root.current, window = element?.ownerDocument.defaultView;
    if (!element || !window) return;
    const resize = () => {
      // 隐藏或尚未布局时保留密度，避免无尺寸观测触发视图切换。
      const width = element.clientWidth;
      if (width <= 0) return;
      controller.setCompact(width < 1100);
      setMobile(width <= 900);
      if (width > 900) setDrawerOpen(false);
    };
    resize();
    const observer = window.ResizeObserver ? new window.ResizeObserver(resize) : null;
    observer?.observe(element);
    window.addEventListener('resize', resize);
    return () => { observer?.disconnect(); window.removeEventListener('resize', resize); };
  }, [controller]);
  useEffect(() => {
    const window = root.current?.ownerDocument.defaultView;
    if (!window) return;
    const changed = () => controller.navigate(window.location.hash);
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, [controller]);
  const navigate = useCallback((route: string) => {
    controller.navigate(route);
    const window = root.current?.ownerDocument.defaultView;
    const destination = controller.snapshot().route;
    if (window && normalizeRoute(window.location.hash) !== destination) window.location.hash = destination;
  }, [controller]);
  useLayoutEffect(() => {
    if (context.signal.aborted) return;
    const release = context.navigation?.registerPresenter((request, signal) => {
      if (signal.aborted || context.signal.aborted) return;
      const { sidebar, footer, route } = resolvePresentation(context, controller.snapshot(), request);
      if (route && normalizeRoute(route) !== controller.snapshot().route) navigate(route);
      if (request.locationId === `view:${request.entryId}`) presentView(controller, request);
      if (sidebar || footer || (request.surface === 'control' && request.pluginId === 'deviceforge_shell' &&
          request.entryId === 'navigation')) setFocused(false);
      if (sidebar && !mobile) setCollapsed(false);
      setDrawerOpen(!!sidebar && mobile);
    });
    return () => { void release?.(); };
  }, [context, controller, mobile, navigate]);
  const page = state.current;
  const pageId = page?.page.id, pluginId = page?.page.pluginId, workspaceId = page?.page.workspaceId;
  const main = useCallback((target: HTMLElement | null) => {
    if (!target || !pageId || !pluginId || !state.available || !context.navigation || context.signal.aborted) return;
    // 有挂载函数的页面等待工作区真实视图完成；不能把空白的外框当作已挂载。
    const unbindPage = page?.page.viewId ? undefined : context.navigation.bind(target, `page:${pageId}`, pluginId);
    const unbindWorkspace = workspaceId ? context.navigation.bind(target, `workspace:${workspaceId}`, pluginId) : undefined;
    return () => { void unbindPage?.(); void unbindWorkspace?.(); };
  }, [context, pageId, page?.page.viewId, pluginId, workspaceId, state.available]);
  const layout = page ? state.model.layouts.find((entry) => entry.workspaceId === page.workspaceId)?.layout : null;
  const ids = layout ? [...instancesIn(layout.root), ...layout.floating.map((view) => view.instanceId), ...layout.overlays.map((view) => view.instanceId)] : [];
  const compactContent = state.compact && state.compactView !== null;
  const titles = compactContent && layout ? tabTitles(layout.root) : null;
  const viewProps = { state, controller, pool, editing: false, framed: false, onReplace: () => {}, onClose: () => {} };
  const cleanupErrors = pool.cleanupSnapshot();
  const compact = collapsed ?? state.compact;
  return <ShellHost.Provider value={context}><Sheet open={mobile && drawerOpen} onOpenChange={setDrawerOpen}>
  <div ref={root} data-surface-scope="" data-navigation-collapsed={compact} data-navigation-mobile={mobile} data-focused={focused}
    className={`@container/default-shell grid transition-[grid-template-columns] duration-200 ease-out h-full min-h-0 min-w-0 w-full grid-rows-[fit-content(28%)_minmax(0,1fr)_fit-content(20%)] overflow-hidden text-ink ${focused || mobile ? 'grid-cols-[0px_minmax(0,1fr)]' : compact ? 'grid-cols-[64px_minmax(0,1fr)]' : 'grid-cols-[212px_minmax(0,1fr)]'} ${reduced ? 'reduce-motion' : ''}`}>
    {!mobile && <ShellNavigation state={state} compact={compact} hidden={focused} navigate={navigate}>
      <ChromeAddons context={context} region="sidebar" pool={pool} state={state} />
    </ShellNavigation>}
    <ShellHeader searchInput={searchInput} state={state} compact={compact} mobile={mobile} focused={focused} reduced={reduced} connection={connectionState}
      tools={<ChromeAddons context={context} region="header" placement="tools" pool={pool} state={state} />}
      primary={<ChromeAddons context={context} region="header" placement="primary" pool={pool} state={state} />}
      onCollapse={() => setCollapsed(!compact)} onFocus={() => setFocused((value) => !value)}
      onReduced={() => setReduced((value) => !value)} onRefresh={() => { void connection.refresh(); facts.refresh(); }} navigate={navigate}>
      <ChromeAddons context={context} region="header" pool={pool} state={state} />
    </ShellHeader>
    <main ref={main} id="workplane" tabIndex={-1} data-product-workspace className="col-start-2 flex min-h-0 min-w-0 flex-col overflow-hidden bg-card">
      {page && !state.available && <p role="status" className="shrink-0 border-b border-warning/25 bg-warning/10 px-4 py-3 text-xs leading-6 text-warning">此页面的插件暂不可用。草稿已保留，你可以先使用其他页面。</p>}
      {state.notice && <p role="status" className="shrink-0 px-4 py-2 text-xs text-body">{state.notice}</p>}
      {state.routeConflicts.length > 0 && <p role="alert" className="max-h-[20%] shrink-0 overflow-auto border-b border-warning/25 bg-warning/10 px-4 py-3 text-xs leading-6 text-warning">页面地址冲突：{state.routeConflicts.join('、')}。请打开恢复面板，检查哪些插件使用了同一地址。草稿已保留。</p>}
      <ChromeAddons context={context} region="page" pool={pool} state={state} />
      {compactContent && ids.length > 1 && <div role="tablist" aria-label="当前页面功能" className="flex min-w-0 shrink-0 overflow-x-auto border-b border-hairline bg-card">
        {ids.map((id) => {
          const title = titles?.get(id) ?? titleFor(id, state, '等待插件');
          return <button type="button" role="tab" key={id} aria-selected={state.compactView === id} onClick={() => controller.selectCompact(id)}
            title={title} className={`max-w-full shrink-0 truncate border-b-2 px-4 py-2.5 text-xs focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${state.compactView === id ? 'border-primary font-semibold text-primary' : 'border-transparent text-body hover:bg-surface-hover'}`}>{title}</button>;
        })}
      </div>}
      <div data-workspace-canvas className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
        {compactContent && state.compactView ? <ViewFrame {...viewProps} instanceId={state.compactView} />
          : layout?.root ? <LayoutNode {...viewProps} node={layout.root} path={[]} /> : <div className="flex h-full min-h-0 flex-col items-center justify-center gap-2 overflow-auto p-6 text-center">
            <h2 className="text-sm font-semibold">{page ? '插件尚未提供页面内容' : state.route !== '/' ? '当前页面暂不可用' : '暂无可用页面'}</h2>
            <p className="max-w-md text-xs leading-6 text-body">{!page && state.route !== '/'
              ? '插件可能仍在加载。若页面一直未出现，请检查插件是否启用。'
              : '在插件市场启用所需插件后，页面会自动出现。'}</p>
          </div>}
        {!compactContent && layout?.floating.map((view) => <FloatingView {...viewProps} key={view.instanceId} view={view} overlay={false} />)}
        {!compactContent && layout?.overlays.map((view) => <FloatingView {...viewProps} key={view.instanceId} view={view} overlay />)}
      </div>
      {panels && page && state.available && !focused && <WorkspacePanels surface={panels} key={page.page.id} context={context}
        pageId={page.page.id} workspaceId={page.workspaceId} />}
    </main>
    <ShellStatus state={state} connection={connectionState} facts={facts.snapshot}>
      <div aria-label="任务与通知" className={`min-h-0 min-w-0 max-w-full flex-wrap items-center gap-x-4 gap-y-1 empty:hidden ${focused ? 'hidden' : 'flex'}`}>
        <ChromeAddons context={context} region="footer" pool={pool} state={state} /><StorageStatus context={context} warningsOnly />
        {cleanupErrors.length > 0 && <span title={cleanupErrors.join('\n')} className="text-warning">清理失败 {cleanupErrors.length}</span>}
      </div>
    </ShellStatus>
  </div>
  {mobile && <SheetContent side="left" className={`min-h-0 gap-0 bg-studio-sidebar text-[15px] text-studio-white ${reduced ? 'reduce-motion' : ''}`}>
    <SheetHeader>
      <SheetTitle className="text-[17px] text-studio-white">工坊导航</SheetTitle>
      <SheetDescription className="text-studio-muted">选择工具，继续当前设备工作</SheetDescription>
    </SheetHeader>
    <ShellNavigationLinks state={state} compact={false} drawer navigate={(route) => { navigate(route); setDrawerOpen(false); }}>
      <ChromeAddons context={context} region="sidebar" pool={pool} state={state} />
    </ShellNavigationLinks>
  </SheetContent>}
  </Sheet></ShellHost.Provider>;
}
