import { hostUi } from '@deviceforge/plugin-sdk';
import type { Dispose, HostContext, WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import {
  DEVICE_APPS_VIEW, DEVICE_DIRECTORY_VIEW_ID, DEVICE_ENTRY_ACTIONS, DEVICE_SCREEN_ACTIONS, DEVICE_WORKBENCH_INSTANCE_ID,
  DEVICE_WORKBENCH_PANE_EVENT, DEVICE_WORKBENCH_VIEW_ID, DEVICES_PLUGIN_ID, DEVICES_WORKSPACE_ID, sameDevice, targetReference,
} from './contracts.ts';
import { createWorkbenchChildren } from './workbench-children.ts';
import { WorkbenchChild } from './workbench-child.tsx';
import { WorkbenchDialog } from './workbench-dialog.tsx';
import { WorkbenchTools } from './workbench-tools.tsx';
import { useDeviceSnapshot, useDirectoryObservation } from './workspace-hooks.ts';
import { DeviceInspector } from './device-inspector.tsx';
import { DEVICE_NAME } from './device-name.ts';
import { useProfiles } from './profiles.ts';
import { DeviceSwitcher } from './device-switcher.tsx';
import { createWorkbenchControls } from './workbench-controls.ts';
import type { WorkbenchControls } from './workbench-controls.ts';
import { createDeviceDirectory } from './directory.ts';
import type { DeviceDirectoryModel } from './directory.ts';

export function DeviceWorkbench({ context, instance, children, controls }: {
  readonly context: HostContext;
  readonly instance: WorkspaceViewContext;
  readonly children: ReturnType<typeof createWorkbenchChildren>;
  readonly controls?: WorkbenchControls;
}) {
  const ui = hostUi();
  const { useCallback, useEffect, useLayoutEffect, useRef, useState } = ui.React;
  const [bridge] = useState(() => controls ?? createWorkbenchControls(context));
  useEffect(() => () => { if (!controls) bridge.releaseHeader(); }, [bridge, controls]);
  // 目标改变会撤销旧实例。卸载前的最后一次渲染仍使用本次挂载的目标。
  const [mounted] = useState(() => instance.snapshot());
  const [visible, setVisible] = useState(mounted.visible);
  const [expanded, setExpanded] = useState(false);
  const origin = useRef<HTMLButtonElement | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const actionRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    setExpanded(false);
    origin.current?.focus({ preventScroll: true });
    origin.current = null;
  }, []);
  const toggle = useCallback((button: HTMLButtonElement) => {
    actionRef.current?.querySelector<HTMLButtonElement>('[data-tools-open] [aria-label="关闭画面工具"]')?.click();
    if (expanded) { close(); return; }
    origin.current = button;
    setExpanded(true);
  }, [expanded, close]);
  const [capabilitiesOpen, setCapabilitiesOpen] = useState(false);
  const [connectionOpen, setConnectionOpen] = useState(false);
  const [applicationsOpen, setApplicationsOpen] = useState(false);
  useLayoutEffect(() => {
    if (!applicationsOpen || !visible || !children.applicationsInstanceId) return;
    const id = children.applicationsInstanceId;
    const setVisible = (next: boolean) => {
      if (context.signal.aborted || instance.signal.aborted) return;
      const child = children.ui.snapshot().instances.find(item => item.instanceId === id);
      if (child?.provider?.pluginId === DEVICE_APPS_VIEW.pluginId && child.visible !== next)
        children.ui.setVisible(id, next);
    };
    setVisible(true);
    return () => setVisible(false);
  }, [applicationsOpen, visible, children, context, instance]);
  const pending = useRef<DeviceDirectoryModel | null>(null);
  useEffect(() => () => { void pending.current?.dispose(); pending.current = null; }, [context]);
  const refresh = async () => {
    if (pending.current || !context.devices || context.signal.aborted || instance.signal.aborted) return;
    const model = createDeviceDirectory(context);
    pending.current = model;
    try { await model.refresh(); }
    finally {
      if (pending.current === model) pending.current = null;
      void model.dispose();
    }
  };
  const discover = () => { void bridge.discover(); };
  const devices = useDeviceSnapshot(context.devices, context.signal);
  const profile = useProfiles(context);
  const observation = useDirectoryObservation(context);
  const reference = targetReference(mounted.target);
  const provider = devices.providers.find((entry) => entry.id === reference?.providerId && entry.generation === reference.generation) ?? null;
  const selected = sameDevice(devices.selected?.reference ?? null, reference) && sameDevice(devices.selection, reference) ? devices.selected : null;
  useEffect(() => {
    let disposed = false;
    const synchronize = (visible: boolean) => {
      if (disposed || context.signal.aborted || instance.signal.aborted) return;
      setVisible(visible);
      if (!visible) {
        setExpanded(false);
        origin.current = null;
        setCapabilitiesOpen(false);
        setConnectionOpen(false);
        setApplicationsOpen(false);
      }
    };
    const release = instance.subscribeVisibility(synchronize);
    try { synchronize(instance.snapshot().visible); }
    catch (error) { disposed = true; void release(); throw error; }
    return () => { disposed = true; void release(); };
  }, [context, instance]);
  const ownsHeader = visible && mounted.instanceId === DEVICE_WORKBENCH_INSTANCE_ID;
  const initial = !reference;
  const page = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const nav = context.navigation;
    const target = page.current;
    if (!ownsHeader || !target || !nav || context.signal.aborted || instance.signal.aborted) return;
    const directory = 'view:' + DEVICE_DIRECTORY_VIEW_ID;
    const releases = [
      nav.bind(target, 'workspace:' + DEVICES_WORKSPACE_ID),
      nav.bind(target, 'view:' + DEVICE_WORKBENCH_VIEW_ID),
      nav.registerPresenter((request, signal) => {
        if (signal.aborted || context.signal.aborted || instance.signal.aborted || !instance.snapshot().visible) return;
        if (!initial && request.pluginId === DEVICE_APPS_VIEW.pluginId && request.surface === 'control') {
          if (!connectionOpen && !capabilitiesOpen) {
            setExpanded(false);
            setApplicationsOpen(true);
          }
          return;
        }
        if (request.route === '/devices') setApplicationsOpen(false);
        const showDirectory = request.pluginId === DEVICES_PLUGIN_ID && request.locationId === directory;
        const showName = request.pluginId === DEVICES_PLUGIN_ID && request.surface === 'control' && request.entryId === DEVICE_NAME;
        if (!showDirectory && (initial || (!showName && !request.locationId.startsWith('surface:' + DEVICE_ENTRY_ACTIONS.id + ':')))) return;
        if (connectionOpen || capabilitiesOpen) return;
        if (actionRef.current?.querySelector('[data-tools-open]'))
          context.extensions?.emitEvent(DEVICE_WORKBENCH_PANE_EVENT, { screenInstanceId: children.screenInstanceId, pane: 'close' });
        origin.current = null;
        setExpanded(showDirectory && !initial);
      }),
    ];
    return () => { for (const release of releases) void release(); };
  }, [context, instance, ownsHeader, initial, children.screenInstanceId, connectionOpen, capabilitiesOpen]);
  const discoveryHandled = useRef(false);
  useLayoutEffect(() => {
    if (!ownsHeader) { discoveryHandled.current = false; return; }
    if (!initial) discoveryHandled.current = false;
    // 定位完成可能早于首读或提供者到达；本次显示已处理，直到离开才重置。
    return bridge.onPresentation(() => { discoveryHandled.current = true; });
  }, [bridge, ownsHeader, initial]);
  useLayoutEffect(() => {
    if (!ownsHeader || !initial || discoveryHandled.current || !devices.providers.length || context.signal.aborted || instance.signal.aborted ||
        !instance.snapshot().visible || (observation.status !== 'confirmed' && observation.status !== 'unconfirmed')) return;
    // 等待首读结束，每次进入选机页只发现一次，列表变动不再触发。
    discoveryHandled.current = true;
    void bridge.discover('automatic');
  }, [ownsHeader, initial, devices.providers.length, observation.status, context, instance, bridge]);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || initial || !visible) return;
    const invoke = (event: Event) => {
      const button = event.target;
      if (!(button instanceof HTMLButtonElement)) return;
      const action = (event as CustomEvent<string>).detail;
      if (action === 'switch') toggle(button);
      else if (action === 'connect') { close(); setConnectionOpen(true); }
      else if (action === 'discover') void bridge.discover();
      else return;
      event.preventDefault();
    };
    canvas.addEventListener('deviceforge:device-action', invoke);
    return () => canvas.removeEventListener('deviceforge:device-action', invoke);
  }, [initial, visible, bridge, toggle, close]);
  useLayoutEffect(() => {
    const target = actionRef.current;
    const points = context.extensions?.points;
    if (!target || !points || initial || context.signal.aborted || instance.signal.aborted) return;
    const slot = points.contribute({ id: `${DEVICE_SCREEN_ACTIONS.id}.${children.screenInstanceId}.${instance.snapshot().generation}`,
      point: DEVICE_SCREEN_ACTIONS, data: children.screenInstanceId, payload: () => target });
    return () => { void slot.dispose(); };
  }, [context, instance, initial, children.screenInstanceId]);
  useLayoutEffect(() => {
    if (!ownsHeader || instance.signal.aborted) return;
    if (capabilitiesOpen) return bridge.expose(null);
    return bridge.expose({ initial, expanded, toggle: initial ? () => search.current?.focus() : toggle,
      connect: () => { close(); setConnectionOpen(true); } });
  }, [bridge, ownsHeader, capabilitiesOpen, expanded, toggle, close, instance, initial]);
  // 原生对话框关闭时会把焦点还给触发按钮。先完成焦点恢复，再打开下一层，避免抽屉误判为点击外部。
  const pendingPane = useRef<{ screenInstanceId: string; pane: 'params' | 'apps' } | null>(null);
  useEffect(() => {
    if (capabilitiesOpen || !pendingPane.current) return;
    const next = pendingPane.current;
    pendingPane.current = null;
    if (!context.signal.aborted && next.screenInstanceId === children.screenInstanceId)
      context.extensions?.emitEvent(DEVICE_WORKBENCH_PANE_EVENT, next);
  }, [capabilitiesOpen, context, children.screenInstanceId]);
  const showPane = context.extensions ? (pane: 'params' | 'apps') => {
    pendingPane.current = { screenInstanceId: children.screenInstanceId, pane };
    setCapabilitiesOpen(false);
  } : undefined;
  return <section ref={page} data-product-page="devices" aria-label="设备工作台" className="@container/device relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-card text-ink">
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col @min-[840px]/device:flex-row">
    {reference ? <DeviceInspector actionRef={actionRef} context={context} devices={devices} reference={reference} selected={selected} provider={provider} instance={instance}
        controls={bridge} visible={visible} expanded={expanded} toggle={toggle} close={close} discover={discover} openCapabilities={() => setCapabilitiesOpen(true)} />
      : <DeviceSwitcher context={context} devices={devices} reference={null} controls={bridge} instance={instance} close={close}
          discover={discover} expanded={visible} search={search} connect={context.devices ? () => setConnectionOpen(true) : undefined}
          observation={observation} refresh={refresh} />}
      {reference && <div ref={canvasRef} aria-label="设备画布" className="relative mx-3 mb-3 flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl bg-studio-scope @min-[840px]/device:mb-4 @min-[840px]/device:ml-0 @min-[840px]/device:mr-4 @min-[1100px]/device:mb-6 @min-[1100px]/device:mr-6">
        <WorkbenchChild instanceId={children.screenInstanceId} context={context} ui={children.ui} />
      </div>}
    </div>
    {applicationsOpen && <WorkbenchDialog open onOpenChange={setApplicationsOpen} title="设备应用" description="当前设备的应用列表">
      <WorkbenchChild instanceId={children.applicationsInstanceId} context={context} ui={children.ui} />
    </WorkbenchDialog>}
    <WorkbenchDialog open={connectionOpen} onOpenChange={setConnectionOpen} title="连接与断开设备" description="输入设备地址。连接或断开成功后，设备列表会自动刷新。">
      <WorkbenchTools kind="connection" context={context} reference={reference} provider={provider} />
    </WorkbenchDialog>
    <WorkbenchDialog open={capabilitiesOpen} onOpenChange={setCapabilitiesOpen} title={(reference && profile(reference)?.alias) ?? selected?.model ?? reference?.localId ?? '设备工具'} description="选择常用工具，或展开高级操作手动输入参数。" side="right">
      <WorkbenchTools kind="capabilities" context={context} reference={reference} provider={provider} onShowPane={showPane} />
    </WorkbenchDialog>
  </section>;
}

export function mountWorkbench(
  target: HTMLElement, context: HostContext, instance: WorkspaceViewContext,
  releaseChildren: (owned: readonly { readonly id: string; readonly generation: number }[]) => void,
  controls: WorkbenchControls,
): Dispose {
  const children = createWorkbenchChildren(context, instance);
  let release: Dispose;
  try { release = hostUi().mountReact(target, <DeviceWorkbench context={context} instance={instance} children={children} controls={controls} />); }
  catch (error) { children.dispose(); releaseChildren(children.owned()); throw error; }
  let closed = false;
  return async () => {
    if (closed) return;
    closed = true;
    children.dispose();
    const failures: unknown[] = [];
    // 先撤销嵌套挂载，再卸载父 React 根，避免在父提交阶段同步卸载另一根。
    try { releaseChildren(children.owned()); } catch (error) { failures.push(error); }
    try { await release(); } catch (error) { failures.push(error); }
    if (failures.length) throw new AggregateError(failures, '设备工作台资源回收未确认');
  };
}
