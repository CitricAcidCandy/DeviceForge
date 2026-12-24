import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import {
  Activity, Box, Command, Crosshair, Layers, List, Minimize2, Puzzle, RotateCcw, Search,
  SlidersHorizontal, Terminal, Wrench, X, Zap,
} from 'lucide-react';
import type { SurfaceContributionInfo } from '../../plugin-sdk/index.ts';
import { moveFree, moveWithin, resizeFree, resizeWithin } from './geometry.ts';
import { registerNavigationDock } from '../navigation.ts';
import type { Rect, ResizeDirection, WindowLayoutMode } from './geometry.ts';
import type { MountedView, SurfaceController, SurfaceWindowSnapshot } from './renderer-contract.ts';
const cn = (...values: Array<string | false | null | undefined>) => values.filter(Boolean).join(' ');

const ICONS: Record<string, typeof Zap> = {
  activity: Activity, bolt: Zap, box: Box, command: Command, crosshair: Crosshair,
  list: List, puzzle: Puzzle, search: Search, sliders: SlidersHorizontal, terminal: Terminal, wrench: Wrench,
};

interface RendererHandle {
  readonly overlayHost: HTMLElement;
  readonly overlayRoot: Root;
}
const renderers = new WeakMap<SurfaceController, RendererHandle>();

function ensureOverlay(controller: SurfaceController, documentRef: Document): RendererHandle {
  const existing = renderers.get(controller);
  if (existing) return existing;
  const overlayHost = documentRef.createElement('div');
  overlayHost.dataset.hostSurfaceOverlay = '';
  overlayHost.style.position = 'fixed';
  overlayHost.style.inset = '0';
  overlayHost.style.zIndex = '45';
  overlayHost.style.pointerEvents = 'none';
  documentRef.body.append(overlayHost);
  const overlayRoot = createRoot(overlayHost);
  overlayRoot.render(<SurfaceOverlay controller={controller} />);
  const handle = { overlayHost, overlayRoot };
  renderers.set(controller, handle);
  return handle;
}

export function disposeRenderer(controller: SurfaceController): void {
  const handle = renderers.get(controller);
  if (!handle) return;
  renderers.delete(controller);
  try { handle.overlayRoot.unmount(); } catch { /* 文档可能已销毁。 */ }
  handle.overlayHost.remove();
}

export function attachDock(controller: SurfaceController, presentationId: string): () => void {
  const presentation = controller.presentationInfo(presentationId);
  if (!presentation) return () => {};
  if (presentation.layout !== 'overlay') ensureOverlay(controller, presentation.anchor.ownerDocument);
  // 独立子节点让新旧挂载互不覆盖，避免父组件提交期间同步卸载。
  const container = presentation.anchor.ownerDocument.createElement('div');
  container.style.display = 'contents';
  presentation.anchor.append(container);
  const root = createRoot(container);
  root.render(<SurfaceDock controller={controller} presentationId={presentationId} />);
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    container.remove();
    queueMicrotask(() => {
      try { root.unmount(); } catch { /* 锚点可能已随插件 DOM 移除。 */ }
    });
  };
}

function SurfaceIcon({ name }: { name: string | null }) {
  const Icon = (name && ICONS[name]) || Box;
  return <Icon aria-hidden="true" className="size-4" />;
}

function SurfaceDock({ controller, presentationId }: { controller: SurfaceController; presentationId: string }) {
  const subscribe = useCallback((listener: () => void) => controller.subscribe(listener), [controller]);
  const revision = useSyncExternalStore(subscribe, controller.revision, controller.revision);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const [menuOpen, setMenuOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const presentation = controller.presentationInfo(presentationId);
  // revision 是目录快照的订阅凭据；每次变化都重新读取按当前上下文解析的结果。
  void revision;
  const all = controller.contributionsFor(presentationId);
  const items = all.filter((item) => item.state === 'active');
  // 同一扩展面可以同时提供普通内容和浮窗。只读覆盖层绝不生成交互入口。
  const layout = presentation?.layout;
  const mixed = layout === 'tabs' || layout === 'inline';
  const tools = mixed ? items.filter(item => item.presentation?.mode === 'floating')
    : layout === 'overlay' ? [] : items;
  const content = mixed ? items.filter(item => item.presentation?.mode !== 'floating')
    : layout === 'overlay' ? items : [];
  const suppressed = all.filter((item) => item.state === 'suppressed').length;
  const embedded = useRef(new Map<string, HTMLElement>());

  useLayoutEffect(() => registerNavigationDock(controller, (request, present) => {
    if (!presentation || !presentation.anchor.isConnected ||
        presentation.anchor.closest('[hidden],[inert]')) return null;
    const index = items.findIndex(item => item.provider.pluginId === request.pluginId &&
      request.locationId === 'surface:' + presentation.surface.id + ':' + item.id);
    if (index < 0) return null;
    const item = items[index]!;
    const toolIndex = tools.indexOf(item);
    if (presentation.layout === 'tabs' && toolIndex < 0) {
      if (selected !== item.id) { if (present) setSelected(item.id); return null; }
    } else if (presentation.layout === 'menu' || (tools.length > 6 && toolIndex >= 5)) {
      if (!menuOpen) { if (present) setMenuOpen(true); return null; }
    }
    return buttons.current.get(item.id) ?? embedded.current.get(item.id) ?? null;
  }), [controller, presentation, items, tools, menuOpen, selected]);

  useEffect(() => {
    const release = controller.registerDockFocus(presentationId, (contributionId) => {
      const target = buttons.current.get(contributionId) ??
        buttons.current.get(contributionId.replace(/^open:/, '')) ??
        toolbarRef.current?.querySelector<HTMLButtonElement>('[data-surface-more]') ?? [...buttons.current.values()][0];
      try { target?.focus({ preventScroll: true }); } catch { /* 入口可能刚被撤销。 */ }
    });
    return () => { void release(); };
  }, [controller, presentationId]);

  useEffect(() => {
    if (!tools.length || (layout !== 'menu' && tools.length <= 6)) setMenuOpen(false);
  }, [tools.length, layout]);

  // 操作区经常位于滚动抽屉或裁剪容器，菜单进入浏览器顶层并跟随触发器。
  useLayoutEffect(() => {
    const panel = menu.current;
    const trigger = toolbarRef.current?.querySelector<HTMLElement>('[data-surface-more]');
    if (!menuOpen || !panel || !trigger) return;
    const viewport = panel.ownerDocument.defaultView;
    if (!viewport) return;
    if (panel.showPopover) panel.showPopover();
    function position() {
      if (!trigger || !panel || !viewport) return;
      const rect = trigger.getBoundingClientRect();
      const below = viewport.innerHeight - rect.bottom - 10;
      const above = rect.top - 10;
      const flip = below < panel.scrollHeight && above > below;
      panel.style.maxHeight = Math.max(0, flip ? above : below) + 'px';
      panel.style.left = Math.max(6, Math.min(viewport.innerWidth - panel.offsetWidth - 6, rect.right - panel.offsetWidth)) + 'px';
      panel.style.top = Math.max(4, flip ? rect.top - panel.offsetHeight - 4 : rect.bottom + 4) + 'px';
    }
    position();
    panel.querySelector<HTMLElement>('[role=menuitem]')?.focus({ preventScroll: true });
    viewport.addEventListener('resize', position);
    viewport.addEventListener('scroll', position, true);
    return () => {
      viewport.removeEventListener('resize', position);
      viewport.removeEventListener('scroll', position, true);
      if (panel.isConnected && panel.hidePopover) panel.hidePopover();
    };
  }, [menuOpen, tools.length]);

  useEffect(() => {
    if (!menuOpen) return;
    const outside = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Node && toolbarRef.current?.contains(event.target)) return;
      setMenuOpen(false);
    };
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) {
        setMenuOpen(false);
        toolbarRef.current?.querySelector<HTMLButtonElement>('[data-surface-more]')?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', key);
    };
  }, [menuOpen]);

  if (!presentation) return null;
  if (!items.length) return presentation.layout === 'toolbar' ? <div hidden data-surface-toolbar={presentation.surface.id} /> : null;
  const { surface } = presentation;
  const title = controller.title(surface);
  const canvas = presentation.anchor.hasAttribute('data-device-canvas-surface');
  const choices = (entries: typeof items) => entries.filter(item => item.key && all.some(other => other.key === item.key && other.state === 'suppressed')).map(item => {
    const options = all.filter(other => other.key === item.key && ['active', 'suppressed'].includes(other.state));
    // 同一工具的新旧协议并存时只保留当前入口，不额外占用画布放置选择框。
    if (canvas && options.every(option => option.title === item.title)) return null;
    const preferred = controller.preference(surface, item.key!);
    return <select key={item.key} aria-label={item.title + ' · 选择提供者'} title="选择提供者"
      className="max-w-36 rounded-md border border-hairline bg-card px-1 text-xs text-ink"
      value={options.some(option => option.id === preferred) ? preferred! : ''}
      onChange={event => controller.chooseProvider(presentationId, item.key!, event.currentTarget.value || null)}>
      <option value="">自动选择</option>
      {options.map(option => <option key={option.id} value={option.id}>{option.title} · {option.provider.pluginId}</option>)}
    </select>;
  });
  let body = null;
  if (content.length) {
    const active = content.find(item => item.id === selected) ?? content[0]!;
    const overlay = layout === 'overlay';
    body = <div data-surface-layout={layout} className={overlay ? 'pointer-events-none absolute inset-0 overflow-hidden' : 'min-w-0'}>
      {!overlay && choices(content)}
      {layout === 'tabs' && <div role="tablist" aria-label={title} className="flex gap-1 overflow-x-auto">
        {content.map((item, index) => <button type="button" key={item.id} role="tab" aria-selected={item === active}
          id={presentationId + '-tab-' + index} aria-controls={presentationId + '-panel'} tabIndex={item === active ? 0 : -1}
          className="shrink-0 rounded-md px-2 py-1 text-xs hover:bg-surface-hover aria-selected:bg-studio-selected"
          onClick={() => setSelected(item.id)} onKeyDown={event => {
            const next = event.key === 'ArrowRight' ? (index + 1) % content.length : event.key === 'ArrowLeft' ?
              (index - 1 + content.length) % content.length : event.key === 'Home' ? 0 : event.key === 'End' ? content.length - 1 : -1;
            if (next < 0) return;
            event.preventDefault();
            setSelected(content[next]!.id);
            event.currentTarget.ownerDocument.getElementById(presentationId + '-tab-' + next)?.focus();
          }}>{item.title}</button>)}
      </div>}
      <div {...(layout === 'tabs' ? { role: 'tabpanel', id: presentationId + '-panel',
        'aria-labelledby': presentationId + '-tab-' + content.indexOf(active) } : {})}>
        {(layout === 'tabs' ? [active] : content).map(item => <EmbeddedView key={item.id + ':' + item.provider.generation}
          controller={controller} presentationId={presentationId} contributionId={item.id} overlay={overlay} embedded={embedded.current} />)}
      </div>
    </div>;
  }
  const direct = layout === 'menu' ? [] : tools.length > 6 ? tools.slice(0, 5) : tools;
  const overflow = tools.slice(direct.length);
  const renderItem = (item: SurfaceContributionInfo, inMenu = false) => {
    const labelled = (canvas || mixed) && !inMenu;
    const prefix = item.title.trimStart().split(/\s+/, 1)[0] ?? '';
    const window = item.kind === 'view' ? controller.windowFor(presentationId, item.id) : null;
    const state = window?.state ?? null;
    const collapsed = window?.collapsed ?? false;
    return (
      <button
        key={item.id}
        ref={(node) => { if (node) buttons.current.set(item.id, node); else buttons.current.delete(item.id); }}
        type="button"
        role={inMenu ? 'menuitem' : undefined}
        data-surface-item=""
        data-surface-contribution={item.id}
        title={collapsed ? '空间不足，工具已收起；放大窗口或关闭遮挡区域后可恢复' : item.description ?? item.title}
        aria-label={item.title}
        aria-pressed={item.kind === 'view' ? state !== null : undefined}
        data-surface-collapsed={collapsed ? 'true' : undefined}
        onClick={() => { setMenuOpen(false); controller.openContribution(presentationId, item.id); }}
        className={cn(
          'inline-flex h-9 shrink-0 items-center justify-center rounded-full text-studio-black hover:bg-surface-hover',
          inMenu ? 'w-full justify-start gap-2 px-3 text-left text-xs font-medium'
            : labelled ? 'gap-1.5 px-2 text-xs font-medium' : 'size-9',
          state !== null && 'bg-studio-selected',
        )}
      >
        <SurfaceIcon name={item.icon} />
        {labelled && <span className="max-w-32 truncate @max-[520px]/device-screen:max-w-12">
          {prefix}<span className="@max-[520px]/device-screen:hidden">{item.title.trimStart().slice(prefix.length)}</span>
        </span>}
        {inMenu && <span className="truncate">{item.title}</span>}
      </button>
    );
  };
  const definition = controller.presentationInfo(presentationId);
  const collapsedWindows = tools
    .map((item) => item.kind === 'view' ? controller.windowFor(presentationId, item.id) : null)
    .filter((win): win is SurfaceWindowSnapshot => !!win?.collapsed);
  const collapsed = collapsedWindows.length > 0;
  const toolbar = tools.length > 0 && (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label={title}
      data-surface-toolbar={presentation.surface.id}
      data-surface-suppressed={suppressed}
      className="relative flex max-w-full shrink-0 flex-wrap items-center gap-1 rounded-full bg-card/90 px-1"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing && menuOpen) {
          setMenuOpen(false);
          toolbarRef.current?.querySelector<HTMLButtonElement>('[data-surface-more]')?.focus({ preventScroll: true });
        }
      }}
    >
      {choices(tools)}
      {direct.map((item) => renderItem(item))}
      {overflow.length > 0 && (
        <div className="relative flex shrink-0">
          <button
            type="button"
            data-surface-more=""
            aria-label={layout === 'menu' ? title : '更多' + title}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title={layout === 'menu' ? title : '更多' + title}
            onClick={() => setMenuOpen((open) => !open)}
            className="grid size-9 place-items-center rounded-full text-studio-black hover:bg-surface-hover aria-expanded:bg-studio-selected"
          >
            <Command aria-hidden="true" className="size-4" />
          </button>
          {menuOpen && (
            <div ref={menu} role="menu" aria-label={title} popover="manual"
              onKeyDown={event => {
                if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
                const children = [...event.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]')];
                const index = children.findIndex(child => child === event.target);
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? children.length - 1 :
                  (index + (event.key === 'ArrowDown' ? 1 : -1) + children.length) % children.length;
                event.preventDefault(); children[next]?.focus();
              }}
              className="fixed inset-auto z-[450] m-0 flex min-w-[180px] max-w-[calc(100vw-12px)] flex-col gap-0.5 overflow-y-auto rounded-2xl border border-hairline bg-card p-1.5 text-xs shadow-lg">
              {overflow.map((item) => renderItem(item, true))}
            </div>
          )}
        </div>
      )}
      {presentation.lastError && (
        <span role="alert" title={presentation.lastError}
          className="max-w-48 truncate rounded-full bg-warning/10 px-2 text-[11px] text-warning">
          {presentation.lastError}
        </span>
      )}
      {collapsed && (
        <span role="status" data-surface-space-hint=""
          className="inline-flex max-w-80 items-center gap-1.5 rounded-full bg-warning/10 px-2 py-0.5 text-[11px] text-warning">
          <span className="truncate">空间不足，工具已收起；放大窗口、关闭遮挡或切换自由布局打开</span>
          <button
            type="button"
            data-surface-open-free=""
            aria-label="以自由布局打开工具窗"
            onClick={() => { for (const win of collapsedWindows) controller.setWindowLayoutMode(win.id, 'free'); }}
            className="shrink-0 rounded-full bg-card px-2 py-0.5 font-medium text-studio-black shadow-xs hover:bg-surface-hover"
          >
            自由布局打开
          </button>
        </span>
      )}
      <span className="sr-only" data-surface-definition={definition ? `${definition.surface.id}@${definition.surface.version}` : ''}>
        {tools.length} 个工具
      </span>
    </div>
  );
  // 外壳提供独立入口时，浮窗贡献不在页面内创建工具行。无外壳的呈现仍能就地打开。
  const outlet = mixed && toolbar && presentation.anchor.closest('[data-surface-scope]')
    ?.querySelector<HTMLElement>('[data-surface-floating-outlet]');
  return <>{outlet ? createPortal(toolbar, outlet) : toolbar}{body}</>;
}

function EmbeddedView({ controller, presentationId, contributionId, overlay, embedded }: {
  embedded: Map<string, HTMLElement>;
  controller: SurfaceController; presentationId: string; contributionId: string; overlay: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const binding = useRef<{ lease: MountedView; signature: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const view = controller.embeddedView(presentationId, contributionId);
  const identity = view?.identity;
  const valid = !!view && !view.error;
  useLayoutEffect(() => {
    if (!host.current || !valid) return;
    const cancellation = new AbortController();
    const element = host.current.ownerDocument.createElement('div');
    if (overlay) { element.style.position = 'absolute'; element.style.inset = '0'; element.inert = true; }
    host.current.append(element);
    setError(null);
    const release = async (lease: MountedView) => { try { await lease.release(); } catch { /* 隔离提供者释放错误。 */ } };
    void controller.mountEmbedded(presentationId, contributionId, element, cancellation.signal).then(lease => {
      const current = controller.embeddedView(presentationId, contributionId);
      if (cancellation.signal.aborted || !current || current.error || current.identity !== identity) return release(lease);
      binding.current = { lease, signature: current.signature };
      embedded.set(contributionId, element);
      if (current.signature !== view.signature) lease.setTarget(current.target);
    }).catch(() => { if (!cancellation.signal.aborted) setError('扩展视图加载失败'); });
    return () => {
      cancellation.abort();
      embedded.delete(contributionId);
      if (binding.current) void release(binding.current.lease);
      binding.current = null;
      element.remove();
    };
  }, [controller, presentationId, contributionId, identity, valid]);
  useLayoutEffect(() => {
    const linked = binding.current;
    if (!linked || !view || view.error || linked.signature === view.signature) return;
    try {
      linked.signature = view.signature;
      linked.lease.setTarget(view.target);
      setError(null);
    } catch { setError('扩展视图更新失败'); }
  }, [view?.signature]);
  return <>{!overlay && (error || view?.error) && <div role="alert">{error ?? view?.error}</div>}
    <div ref={host} hidden={!!error} data-surface-embedded={contributionId} /></>;
}

function SurfaceOverlay({ controller }: { controller: SurfaceController }) {
  const subscribe = useCallback((listener: () => void) => controller.subscribe(listener), [controller]);
  useSyncExternalStore(subscribe, controller.revision, controller.revision);
  const windows = controller.allWindows();
  const activeInteraction = windows.find((item) => item.interacting);
  return <>
    {activeInteraction && (
      <div
        data-surface-interaction-shield=""
        aria-hidden="true"
        onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); }}
        onPointerMove={(event) => { event.preventDefault(); event.stopPropagation(); }}
        onPointerUp={(event) => { event.preventDefault(); event.stopPropagation(); }}
        style={{
          position: 'fixed', inset: 0, zIndex: Math.max(0, activeInteraction.z - 1),
          pointerEvents: 'auto', touchAction: 'none',
        }}
      />
    )}
    {windows.map((item) => <SurfaceWindow key={item.id} controller={controller} windowId={item.id} />)}
  </>;
}

interface Interaction {
  readonly mode: 'move' | 'resize';
  readonly layoutMode: WindowLayoutMode;
  readonly direction?: ResizeDirection;
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly rect: Rect;
  readonly container: Rect;
  readonly minimum: { width: number; height: number };
  readonly maximum: { width: number; height: number };
  readonly cleanup?: () => void;
}

function SurfaceWindow({ controller, windowId }: { controller: SurfaceController; windowId: string }) {
  const subscribe = useCallback((listener: () => void) => controller.subscribe(listener), [controller]);
  useSyncExternalStore(subscribe, controller.revision, controller.revision);
  const snapshot = controller.getWindow(windowId);
  const rootRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const leaseRef = useRef<{ signature: string; lease: MountedView | null } | null>(null);
  const interaction = useRef<Interaction | null>(null);
  const [mountError, setMountError] = useState<string | null>(null);
  const [previousVisible, setPreviousVisible] = useState(false);
  const viewKey = snapshot ? `${snapshot.view.pluginId}:${snapshot.view.viewId}` : '';

  // 收起与暂时空间不足只隐藏窗口，不卸载视图，因此草稿保留；关闭才结束 effect。
  useEffect(() => {
    if (!snapshot) return;
    const content = contentRef.current;
    if (!content) return;
    const cancellation = new AbortController();
    let cancelled = false, mounted: MountedView | null = null;
    content.replaceChildren();
    setMountError(null);
    leaseRef.current = null;
    void Promise.resolve().then(() => controller.mountView(windowId, content, cancellation.signal)).then((lease) => {
      const latest = controller.getWindow(windowId);
      if (cancelled || cancellation.signal.aborted || !latest) {
        try { void Promise.resolve(lease.release()).catch(() => {}); } catch { /* 隔离晚到释放异常。 */ }
        return;
      }
      mounted = lease;
      leaseRef.current = { signature: latest.targetSignature, lease };
      if (latest.target !== null) {
        try { lease.setTarget(latest.target); } catch { /* 目标没变或提供者已经更换。 */ }
      }
    }).catch((error: unknown) => {
      if (!cancelled && !cancellation.signal.aborted) {
        setMountError(error instanceof Error ? error.message : '视图挂载失败');
      }
    });
    return () => {
      cancelled = true;
      cancellation.abort();
      leaseRef.current = null;
      try { void Promise.resolve(mounted?.release()).catch(() => {}); } catch { /* 关闭时可恢复清理失败。 */ }
      content.replaceChildren();
    };
    // 视图身份变化才重挂；上下文更新通过 setTarget 表达，不重建草稿。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controller, windowId, viewKey]);

  useEffect(() => {
    if (!snapshot || snapshot.target === null) return;
    const current = leaseRef.current;
    if (!current?.lease || current.signature === snapshot.targetSignature) return;
    try {
      current.lease.setTarget(snapshot.target);
      current.signature = snapshot.targetSignature;
    } catch { /* 晚到的旧挂载不能覆盖新代次；目录变化会触发下一次解析。 */ }
  }, [snapshot?.targetSignature]);

  useEffect(() => {
    const content = contentRef.current;
    if (!content || !snapshot || snapshot.fit !== 'content' || typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!content.isConnected) return;
        const height = Math.ceil(content.getBoundingClientRect().height);
        if (height > 0) controller.measureContent(windowId, height);
      });
    });
    observer.observe(content);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, [controller, windowId, snapshot?.fit]);

  useEffect(() => {
    const visible = !!snapshot && snapshot.state === 'open' && !snapshot.collapsed;
    if (visible && !previousVisible) {
      try { rootRef.current?.focus({ preventScroll: true }); } catch { /* 窗口可能已经关闭。 */ }
    }
    setPreviousVisible(visible);
  }, [snapshot?.state, snapshot?.collapsed]);

  const cancelInteraction = useCallback(() => {
    const active = interaction.current;
    if (!active) return;
    interaction.current = null;
    active.cleanup?.();
    try {
      if (rootRef.current?.hasPointerCapture?.(active.pointerId)) rootRef.current.releasePointerCapture(active.pointerId);
    } catch { /* 指针可能由浏览器自动释放。 */ }
    controller.cancelWindowInteraction(windowId);
  }, [controller, windowId]);

  useEffect(() => {
    const blur = () => { if (interaction.current) cancelInteraction(); };
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('blur', blur);
      interaction.current?.cleanup?.();
    };
  }, [cancelInteraction]);

  if (!snapshot) return null;
  const visible = snapshot.state === 'open' && !snapshot.collapsed;

  function applyInteractionMove(active: Interaction, clientX: number, clientY: number) {
    const dx = clientX - active.startX, dy = clientY - active.startY;
    const rect = active.layoutMode === 'free'
      ? (active.mode === 'move'
        ? moveFree(active.rect, active.container, dx, dy)
        : resizeFree(active.rect, active.container, active.direction!, dx, dy, active.minimum, active.maximum))
      : (active.mode === 'move'
        ? moveWithin(active.rect, active.container, dx, dy)
        : resizeWithin(active.rect, active.container, active.direction!, dx, dy, active.minimum, active.maximum));
    controller.previewWindowRect(windowId, rect);
  }
  function finishInteraction(pointerId: number, commit: boolean) {
    const active = interaction.current;
    if (!active || active.pointerId !== pointerId) return;
    interaction.current = null;
    active.cleanup?.();
    try {
      if (rootRef.current?.hasPointerCapture?.(active.pointerId)) rootRef.current.releasePointerCapture(active.pointerId);
    } catch { /* 捕获可能已丢失。 */ }
    const latest = controller.getWindow(windowId);
    if (commit && latest?.rect) controller.commitWindowRect(windowId, latest.rect);
    else controller.cancelWindowInteraction(windowId);
  }
  function startInteraction(event: React.PointerEvent, mode: 'move' | 'resize', direction?: ResizeDirection) {
    const container = snapshot?.layoutMode === 'free' ? (snapshot.bounds ?? snapshot.cell) : snapshot?.cell;
    if (!snapshot || !snapshot.rect || !container || event.button !== 0 || !event.isPrimary) return;
    if (mode === 'move' && event.target instanceof Element && event.target.closest('button')) return;
    event.stopPropagation();
    event.preventDefault();
    let captured = false;
    if (typeof rootRef.current?.setPointerCapture === 'function') {
      try {
        rootRef.current.setPointerCapture(event.pointerId);
        captured = typeof rootRef.current.hasPointerCapture === 'function'
          ? rootRef.current.hasPointerCapture(event.pointerId)
          : true;
      } catch { captured = false; }
    }
    let cleanup: (() => void) | undefined;
    if (!captured) {
      const onMove = (nativeEvent: globalThis.PointerEvent) => {
        const active = interaction.current;
        if (!active || active.pointerId !== nativeEvent.pointerId) return;
        nativeEvent.preventDefault();
        nativeEvent.stopPropagation();
        applyInteractionMove(active, nativeEvent.clientX, nativeEvent.clientY);
      };
      const onUp = (nativeEvent: globalThis.PointerEvent) => {
        if (interaction.current?.pointerId !== nativeEvent.pointerId) return;
        nativeEvent.stopPropagation();
        finishInteraction(nativeEvent.pointerId, true);
      };
      const onCancel = (nativeEvent: globalThis.PointerEvent) => {
        if (interaction.current?.pointerId !== nativeEvent.pointerId) return;
        nativeEvent.stopPropagation();
        finishInteraction(nativeEvent.pointerId, false);
      };
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', onCancel, true);
      cleanup = () => {
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUp, true);
        window.removeEventListener('pointercancel', onCancel, true);
      };
    }
    interaction.current = {
      mode, layoutMode: snapshot.layoutMode, ...(direction ? { direction } : {}), pointerId: event.pointerId,
      startX: event.clientX, startY: event.clientY, rect: snapshot.rect, container,
      minimum: snapshot.minimum, maximum: snapshot.maximum, ...(cleanup ? { cleanup } : {}),
    };
    controller.beginWindowInteraction(windowId);
  }
  function moveInteraction(event: React.PointerEvent) {
    const active = interaction.current;
    if (!active || active.pointerId !== event.pointerId) return;
    event.stopPropagation();
    event.preventDefault();
    applyInteractionMove(active, event.clientX, event.clientY);
  }
  function endInteraction(event: React.PointerEvent, commit: boolean) {
    const active = interaction.current;
    if (!active || active.pointerId !== event.pointerId) return;
    event.stopPropagation();
    finishInteraction(event.pointerId, commit);
  }

  const resizeHandle = (direction: ResizeDirection, className: string) => snapshot.resizable && (
    <div
      key={direction}
      role="separator"
      aria-label={`调整工具窗大小 ${direction}`}
      data-surface-resize={direction}
      onPointerDown={(event) => { event.stopPropagation(); startInteraction(event, 'resize', direction); }}
      className={cn('absolute z-20 touch-none', className)}
    />
  );
  return (
    <section
      ref={rootRef}
      role="dialog"
      aria-modal={false}
      aria-label={snapshot.title}
      tabIndex={-1}
      hidden={!visible}
      data-host-surface-window=""
      data-surface-window={windowId}
      data-surface-contribution={snapshot.contributionId}
      data-surface-window-state={snapshot.state}
      data-surface-layout-mode={snapshot.layoutMode}
      data-surface-collapsed={snapshot.collapsed ? 'true' : 'false'}
      data-surface-resizable={snapshot.resizable ? 'true' : 'false'}
      onPointerDown={(event) => { event.stopPropagation(); controller.focusWindow(windowId); }}
      onPointerMove={moveInteraction}
      onPointerUp={(event) => endInteraction(event, true)}
      onPointerCancel={(event) => endInteraction(event, false)}
      onLostPointerCapture={(event) => { if (interaction.current?.pointerId === event.pointerId) endInteraction(event, false); }}
      style={{
        position: 'fixed', left: snapshot.rect?.x ?? 0, top: snapshot.rect?.y ?? 0,
        width: snapshot.rect?.width ?? snapshot.minimum.width, height: snapshot.rect?.height ?? snapshot.minimum.height,
        zIndex: snapshot.z, pointerEvents: 'auto',
      }}
      className={cn(
        'flex flex-col overflow-hidden rounded-2xl border border-hairline bg-card text-studio-black shadow-lg outline-none',
        !visible && 'hidden',
      )}
    >
      <header
        data-surface-titlebar=""
        onPointerDown={(event) => startInteraction(event, 'move')}
        className="flex h-11 shrink-0 cursor-grab touch-none select-none items-center justify-between gap-2 border-b border-hairline px-3 active:cursor-grabbing"
      >
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <SurfaceIcon name={snapshot.icon} />
          <span className="truncate">{snapshot.title}</span>
        </span>
        <span className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            data-surface-layout-toggle=""
            aria-pressed={snapshot.layoutMode === 'free'}
            aria-label={snapshot.layoutMode === 'free' ? '切换为避让布局' : '切换为自由布局'}
            title={snapshot.layoutMode === 'free' ? '当前为自由布局，点击恢复自动避让受保护区域' : '切换为自由布局（允许停靠在受保护区域上方）'}
            onClick={() => controller.setWindowLayoutMode(windowId, snapshot.layoutMode === 'free' ? 'avoid' : 'free')}
            className={cn(
              'grid size-7 place-items-center rounded-full text-studio-black hover:bg-surface-hover',
              snapshot.layoutMode === 'free' && 'bg-studio-selected',
            )}
          ><Layers aria-hidden="true" className="size-3.5" /></button>
          <button
            type="button"
            aria-label="收起工具窗"
            title="收起工具窗"
            onClick={() => controller.minimizeWindow(windowId)}
            className="grid size-7 place-items-center rounded-full text-studio-black hover:bg-surface-hover"
          ><Minimize2 aria-hidden="true" className="size-3.5" /></button>
          <button
            type="button"
            aria-label="恢复默认布局"
            title="恢复默认布局"
            onClick={() => controller.resetWindowLayout(windowId)}
            className="grid size-7 place-items-center rounded-full text-studio-black hover:bg-surface-hover"
          ><RotateCcw aria-hidden="true" className="size-3.5" /></button>
          <button
            type="button"
            aria-label="关闭工具窗"
            title="关闭工具窗"
            onClick={() => controller.closeWindow(windowId)}
            className="grid size-7 place-items-center rounded-full text-studio-black hover:bg-surface-hover"
          ><X aria-hidden="true" className="size-4" /></button>
        </span>
      </header>
      <div className={cn('min-h-0 flex-1 overflow-auto', snapshot.fit === 'scroll' && 'overscroll-contain')}>
        {mountError && (
          <p role="alert" className="m-3 rounded-xl border border-warning/25 bg-warning/10 p-3 text-xs text-warning">
            {mountError}
          </p>
        )}
        <div
          ref={contentRef}
          data-surface-content=""
          className={snapshot.fit === 'content' ? 'w-full' : 'h-full min-h-full w-full'}
        />
      </div>
      {snapshot.resizable && (
        <>
          {resizeHandle('n', 'left-2 right-2 top-0 h-2 cursor-ns-resize')}
          {resizeHandle('s', 'bottom-0 left-2 right-2 h-2 cursor-ns-resize')}
          {resizeHandle('e', 'right-0 bottom-2 top-2 w-2 cursor-ew-resize')}
          {resizeHandle('w', 'left-0 bottom-2 top-2 w-2 cursor-ew-resize')}
          {resizeHandle('nw', 'left-0 top-0 size-4 cursor-nwse-resize')}
          {resizeHandle('ne', 'right-0 top-0 size-4 cursor-nesw-resize')}
          {resizeHandle('sw', 'bottom-0 left-0 size-4 cursor-nesw-resize')}
          {resizeHandle('se', 'bottom-0 right-0 size-4 cursor-nwse-resize')}
        </>
      )}
    </section>
  );
}
