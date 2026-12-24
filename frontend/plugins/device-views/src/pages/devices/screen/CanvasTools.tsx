import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { KeyboardEvent, MouseEvent, RefObject, SyntheticEvent } from 'react';
import { Crosshair, List, MoreHorizontal, Search, Terminal, Wrench, X, Zap } from 'lucide-react';
import type { DeviceRef, Dispose, HostContext, JsonValue, WorkspaceInstanceInput } from '@deviceforge/plugin-sdk';
import { useCanvasLayout } from './canvas-layout.ts';
import {
  CanvasToolsController,
  canvasToolTargetJson,
  type CanvasToolItem,
  type DeviceCanvasMode,
  type DeviceCanvasToolIcon,
} from './canvas-tools-model.ts';
import { useCanvasHostSurface } from './HostedCanvasTools.tsx';
import { cn } from '../../../ui.tsx';

export interface CanvasToolsProps {
  readonly context: HostContext;
  readonly canvasId: string;
  readonly reference: DeviceRef;
  readonly active: boolean;
  readonly mode: DeviceCanvasMode;
  readonly streaming: boolean;
  readonly input: () => boolean;
  readonly control: () => boolean;
  readonly stage: RefObject<HTMLDivElement | null>;
  readonly signal: AbortSignal;
  readonly onBeforeOpen?: () => void;
}

interface OpenViewState {
  readonly contributionId: string;
  readonly viewId: string;
  readonly title: string;
  readonly pluginId: string;
  readonly generation: number;
  readonly instanceId: string;
  readonly target: JsonValue;
  readonly controller: AbortController;
}

const CANVAS_TOOLS_WORKSPACE_ID = 'deviceforge_device_views.canvas-tools';
const ICON_MAP = {
  bolt: Zap,
  terminal: Terminal,
  search: Search,
  crosshair: Crosshair,
  list: List,
  wrench: Wrench,
} as const satisfies Record<DeviceCanvasToolIcon, typeof Zap>;

function sanitizeIdPart(raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9._-]/g, '-').slice(0, 80);
  return cleaned || 'canvas';
}

function stopEvent(event: SyntheticEvent): void {
  event.stopPropagation();
}

function isRealEscape(event: KeyboardEvent): boolean {
  return event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229;
}

export function useCanvasTools(props: CanvasToolsProps) {
  const {
    context, canvasId, reference, active, mode, streaming, input, control, stage, signal, onBeforeOpen,
  } = props;
  const effectiveSignal = signal;
  const [openView, setOpenView] = useState<OpenViewState | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const openViewRef = useRef<OpenViewState | null>(null);
  openViewRef.current = openView;
  const mountedReleaseRef = useRef<{ instanceId: string; release: Dispose | null } | null>(null);
  const viewHostRef = useRef<HTMLDivElement | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const sequenceRef = useRef(0);
  const inputRef = useRef(input);
  const controlRef = useRef(control);
  const onBeforeOpenRef = useRef(onBeforeOpen);
  inputRef.current = input;
  controlRef.current = control;
  const inputAllowed = input();
  const controlAllowed = control();
  onBeforeOpenRef.current = onBeforeOpen;

  const controller = useMemo(() => new CanvasToolsController({
    context,
    canvasId,
    reference,
    active,
    mode,
    streaming,
    input: () => inputRef.current(),
    control: () => controlRef.current(),
    openContributionId: openViewRef.current?.contributionId ?? null,
    signal,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [context, canvasId, reference.providerId, reference.generation, reference.localId, signal]);

  useLayoutEffect(() => {
    controller.update({
      context,
      canvasId,
      reference,
      active,
      mode,
      streaming,
      input: () => inputRef.current(),
      control: () => controlRef.current(),
      openContributionId: openView?.contributionId ?? null,
      signal: effectiveSignal,
    });
  }, [controller, context, canvasId, reference.providerId, reference.generation, reference.localId, active, mode, streaming,
    inputAllowed, controlAllowed, openView?.contributionId, effectiveSignal]);

  const teardownOpenView = useCallback((state: OpenViewState | null) => {
    if (!state) return;
    state.controller.abort();
    const currentMount = mountedReleaseRef.current;
    if (currentMount && currentMount.instanceId === state.instanceId) {
      mountedReleaseRef.current = null;
      if (currentMount.release) {
        try {
          const result = currentMount.release();
          if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
            void Promise.resolve(result).catch(() => {});
          }
        } catch { /* 隔离插件清理异常 */ }
      }
    }
    try {
      context.ui?.close(state.instanceId);
    } catch { /* 实例可能已随 signal 中止自动关闭 */ }
  }, [context.ui]);

  const restoreFocus = useCallback(() => {
    const candidate = triggerRef.current;
    if (candidate && candidate.isConnected && !candidate.disabled) {
      candidate.focus({ preventScroll: true });
      return;
    }
    const more = moreButtonRef.current;
    if (more && more.isConnected && !more.disabled) {
      more.focus({ preventScroll: true });
      return;
    }
    const zoom = stage.current?.querySelector<HTMLElement>('[data-canvas-toolbar] select');
    zoom?.focus({ preventScroll: true });
  }, [stage]);

  const closePanel = useCallback((shouldRestoreFocus = true) => {
    const current = openViewRef.current;
    if (!current) return;
    openViewRef.current = null;
    setOpenView(null);
    teardownOpenView(current);
    if (shouldRestoreFocus) restoreFocus();
  }, [teardownOpenView, restoreFocus]);

  const teardownOpenViewRef = useRef(teardownOpenView);
  teardownOpenViewRef.current = teardownOpenView;
  useEffect(() => () => {
    teardownOpenViewRef.current(openViewRef.current);
    openViewRef.current = null;
    controller.dispose();
  }, [controller]);

  const subscribe = useCallback((listener: () => void) => controller.subscribe(listener), [controller]);
  const getItems = useCallback(() => controller.getItems(), [controller]);
  const items = useSyncExternalStore(subscribe, getItems, () => []);

  // 贡献被撤销、换代或失去有效命令/视图时，自动关闭对应工具窗
  useEffect(() => {
    if (!openView) return;
    const match = items.find((item) => item.id === openView.contributionId);
    if (!match || match.data.kind !== 'view' ||
        match.data.viewId !== openView.viewId ||
        match.provider.pluginId !== openView.pluginId ||
        match.provider.generation !== openView.generation) {
      closePanel(false);
    }
  }, [items, openView, closePanel]);

  useEffect(() => {
    if (!signal.aborted) return;
    closePanel(false);
  }, [signal, closePanel]);

  // 挂载当前打开的工具窗视图，严格处理异步 mount 晚于关闭返回的竞态
  useEffect(() => {
    if (!openView) return;
    const container = viewHostRef.current;
    const ui = context.ui;
    if (!container || !ui?.mount) return;

    const { instanceId, pluginId, viewId, target, controller: viewController } = openView;
    if (openViewRef.current?.instanceId !== instanceId) return;
    const mountController = new AbortController();
    const combinedSignal = AbortSignal.any([signal, viewController.signal, mountController.signal]);
    if (combinedSignal.aborted) return;

    let cancelled = false;
    container.replaceChildren();
    try {
      const openInput: WorkspaceInstanceInput & { readonly transient?: boolean } = {
        instanceId,
        workspaceId: CANVAS_TOOLS_WORKSPACE_ID,
        provider: { pluginId, viewId },
        target,
        visible: active,
        transient: true,
      };
      ui.open(openInput, combinedSignal);
    } catch {
      if (!cancelled) closePanel(false);
      return;
    }

    const mountState: { instanceId: string; release: Dispose | null } = { instanceId, release: null };
    mountedReleaseRef.current = mountState;

    void Promise.resolve()
      .then(() => ui.mount!(instanceId, container, combinedSignal))
      .then((release) => {
        if (cancelled || combinedSignal.aborted || openViewRef.current?.instanceId !== instanceId) {
          try {
            const result = release?.();
            if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
              void Promise.resolve(result).catch(() => {});
            }
          } catch { /* 隔离晚到释放异常 */ }
          return;
        }
        mountState.release = release;
      })
      .catch(() => {
        if (!cancelled && openViewRef.current?.instanceId === instanceId) {
          closePanel(false);
        }
      });

    return () => {
      cancelled = true;
      mountController.abort();
      if (mountedReleaseRef.current === mountState) {
        mountedReleaseRef.current = null;
        if (mountState.release) {
          try {
            const result = mountState.release();
            if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
              void Promise.resolve(result).catch(() => {});
            }
          } catch { /* 隔离清理异常 */ }
        }
      }
      container.replaceChildren();
      try {
        ui.close(instanceId);
      } catch { /* 已关闭 */ }
    };
  }, [openView, context.ui, signal, closePanel]);

  // 切换可见性只同步实例 visible，不销毁工具窗或重建播放器
  useEffect(() => {
    if (!openView) return;
    try {
      context.ui?.setVisible(openView.instanceId, active);
    } catch { /* 实例可能已释放 */ }
  }, [active, openView, context.ui]);

  // 「更多」菜单外部点击与 Esc 关闭
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const node = event.target;
      if (node instanceof Node && menuContainerRef.current?.contains(node)) return;
      setMenuOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        event.stopPropagation();
        setMenuOpen(false);
        moreButtonRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const { slots, panelStyle } = useCanvasLayout(stage, openView !== null && active);
  const hostedSurface = useCanvasHostSurface({
    context, controller, items, canvasId, reference, active, mode, streaming,
    input: inputAllowed, control: controlAllowed, stage, signal,
  });

  const activateItem = useCallback((item: CanvasToolItem, trigger?: HTMLButtonElement | null) => {
    setMenuOpen(false);
    if (trigger) triggerRef.current = trigger;
    if (item.data.kind === 'command') {
      const currentSnapshot = controller.current(item.id);
      if (!currentSnapshot) return;
      const access = controller.getAccess(item.id);
      const commandSignal = access ? AbortSignal.any([signal, access.signal]) : signal;
      const commandId = item.data.commandId;
      void Promise.resolve()
        .then(() => context.extensions?.executeCommand(commandId, canvasToolTargetJson(currentSnapshot), commandSignal))
        .catch(() => { /* 命令执行异常不得拖垮宿主 */ });
      return;
    }

    if (openViewRef.current?.contributionId === item.id) {
      closePanel(true);
      return;
    }
    const currentSnapshot = controller.current(item.id);
    if (!currentSnapshot) return;
    onBeforeOpenRef.current?.();
    const prev = openViewRef.current;
    if (prev) teardownOpenView(prev);
    const seq = ++sequenceRef.current;
    const instanceId = `deviceforge_device_views.canvas-tool.${sanitizeIdPart(canvasId)}.${seq}`;
    const nextState: OpenViewState = {
      contributionId: item.id,
      viewId: item.data.viewId,
      title: item.data.title,
      pluginId: item.provider.pluginId,
      generation: item.provider.generation,
      instanceId,
      target: canvasToolTargetJson(currentSnapshot),
      controller: new AbortController(),
    };
    openViewRef.current = nextState;
    setOpenView(nextState);
  }, [controller, context.extensions, signal, closePanel, teardownOpenView, canvasId]);

  const visibleCount = useMemo(() => {
    if (!items.length) return 0;
    if (slots <= 0) return 0;
    // 旧宿主没有扩展面，文字按钮按三格预留，更多仍为一格。
    if (items.length === 1 || items.length * 3 <= slots) return items.length;
    return Math.floor((slots - 1) / 3);
  }, [items.length, slots]);

  const directItems = items.slice(0, visibleCount);
  const overflowItems = items.slice(visibleCount);
  const hasOverflow = overflowItems.length > 0 && slots >= 1;
  const navigation = !hostedSurface.available && active ? context.navigation : undefined;
  useLayoutEffect(() => {
    if (!navigation || !hasOverflow || signal.aborted) return;
    const release = navigation.registerPresenter((request, cancelled) => {
      if (signal.aborted || cancelled.aborted || !moreButtonRef.current?.isConnected) return;
      if (items.slice(visibleCount).some(item =>
        request.pluginId === item.provider.pluginId && request.locationId === 'point:' + item.id)) setMenuOpen(true);
    });
    return () => { void release(); };
  }, [navigation, hasOverflow, items, visibleCount, signal]);
  const bindTool = (item: CanvasToolItem) => (node: HTMLButtonElement | null) => {
    if (!node || !navigation || signal.aborted) return;
    const release = navigation.bind(node, 'point:' + item.id, item.provider.pluginId);
    return () => { void release(); };
  };

  const buttons = items.length === 0 ? null : (
    <>
      {directItems.map((item) => {
        const Icon = ICON_MAP[item.data.icon];
        const title = item.data.title.trim();
        const prefix = title.split(/\s+/, 1)[0] ?? '';
        const isOpen = openView?.contributionId === item.id;
        return (
          <button
            key={item.id}
            type="button"
            data-canvas-button=""
            data-canvas-tool-id={item.id}
            ref={bindTool(item)}
            title={item.data.title}
            aria-label={item.data.title}
            aria-pressed={item.data.kind === 'view' ? isOpen : undefined}
            aria-expanded={item.data.kind === 'view' ? isOpen : undefined}
            disabled={!item.snapshot.enabled}
            onClick={(event: MouseEvent<HTMLButtonElement>) => activateItem(item, event.currentTarget)}
            className={cn(
              'inline-flex h-9 max-w-32 shrink-0 items-center gap-1.5 rounded-full px-2 text-xs font-medium text-studio-black hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-45',
              isOpen && 'bg-studio-selected',
            )}
          >
            <Icon aria-hidden="true" className="size-4 shrink-0" />
            <span className="truncate">{prefix}<span className="@max-[520px]/device-screen:hidden">{title.slice(prefix.length)}</span></span>
          </button>
        );
      })}
      {hasOverflow && (
        <div ref={menuContainerRef} className="relative flex shrink-0" data-canvas-button="">
          <button
            ref={moreButtonRef}
            type="button"
            aria-label="更多画布工具"
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            title="更多画布工具"
            onClick={() => setMenuOpen((prev) => !prev)}
            className={cn(
              'grid size-9 shrink-0 place-items-center rounded-full text-studio-black hover:bg-surface-hover',
              menuOpen && 'bg-studio-selected',
            )}
          >
            <MoreHorizontal aria-hidden="true" className="size-4" />
          </button>
          {menuOpen && (
            <div
              role="menu"
              aria-label="更多画布工具列表"
              onKeyDown={stopEvent}
              onKeyUp={stopEvent}
              onWheel={stopEvent}
              onPointerDown={stopEvent}
              className="absolute right-0 top-full z-30 mt-2 flex min-w-[168px] flex-col gap-0.5 rounded-2xl border border-hairline bg-card/95 p-1.5 text-xs shadow-lg"
            >
              {overflowItems.map((item) => {
                const Icon = ICON_MAP[item.data.icon];
                const isOpen = openView?.contributionId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitem"
                    data-canvas-tool-id={item.id}
                    ref={bindTool(item)}
                    disabled={!item.snapshot.enabled}
                    onClick={() => activateItem(item, moreButtonRef.current)}
                    className={cn(
                      'inline-flex h-8 w-full items-center gap-2 rounded-xl px-2.5 text-left font-medium text-studio-black hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-45',
                      isOpen && 'bg-studio-selected',
                    )}
                  >
                    <Icon aria-hidden="true" className="size-3.5 shrink-0" />
                    <span className="truncate">{item.data.title}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </>
  );

  const panel = openView ? (
    <section
      data-canvas-panel=""
      role="region"
      aria-label={openView.title}
      hidden={!active}
      inert={!active}
      style={active ? panelStyle : { display: 'none' }}
      onKeyDown={(event) => {
        if (isRealEscape(event)) {
          event.preventDefault();
          event.stopPropagation();
          closePanel(true);
          return;
        }
        stopEvent(event);
      }}
      onKeyUp={stopEvent}
      onPaste={stopEvent}
      onCopy={stopEvent}
      onCut={stopEvent}
      onWheel={stopEvent}
      onPointerDown={stopEvent}
      onPointerMove={stopEvent}
      onPointerUp={stopEvent}
      onCompositionStart={stopEvent}
      onCompositionUpdate={stopEvent}
      onCompositionEnd={stopEvent}
      className="pointer-events-auto z-20 flex flex-col overflow-hidden rounded-2xl border border-hairline bg-card shadow-lg"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-hairline px-3 py-2">
        <span className="truncate text-sm font-medium text-studio-black">{openView.title}</span>
        <button
          type="button"
          aria-label="关闭画布工具"
          title="关闭画布工具"
          onClick={() => closePanel(true)}
          className="grid size-7 shrink-0 place-items-center rounded-full text-studio-black hover:bg-surface-hover"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      </header>
      <div ref={viewHostRef} className="min-h-0 flex-1 overflow-auto" />
    </section>
  ) : null;

  return {
    buttons: hostedSurface.available ? hostedSurface.element : buttons,
    panel: hostedSurface.available ? null : panel,
    closePanel, openContributionId: openView?.contributionId ?? null,
  };
}
