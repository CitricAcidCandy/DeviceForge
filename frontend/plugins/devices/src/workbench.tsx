import { hostUi } from '@deviceforge/plugin-sdk';
import type { Dispose, HostContext, WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import { DEVICE_SCREEN_ACTIONS, DEVICE_WORKBENCH_INSTANCE_ID, DEVICE_WORKBENCH_PANE_EVENT, sameDevice, targetReference } from './contracts.ts';
import { createWorkbenchChildren } from './workbench-children.ts';
import { WorkbenchChild } from './workbench-child.tsx';
import { WorkbenchDialog } from './workbench-dialog.tsx';
import { WorkbenchTools } from './workbench-tools.tsx';
import { useDeviceSnapshot, useDirectoryObservation } from './workspace-hooks.ts';
import { DeviceInspector, inspectorLayout } from './device-inspector.tsx';
import { DeviceSwitcher } from './device-switcher.tsx';
import { headerRows } from './header-presentation.tsx';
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
  const [visible, setVisible] = useState(() => instance.snapshot().visible);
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
  const pending = useRef<DeviceDirectoryModel | null>(null);
  useEffect(() => () => { void pending.current?.dispose(); pending.current = null; }, [context]);
  const refresh = async (operation: 'refresh' | 'discoverAll') => {
    if (pending.current || !context.devices || context.signal.aborted || instance.signal.aborted) return;
    if (operation === 'discoverAll' && bridge.discover()) return;
    const model = createDeviceDirectory(context);
    pending.current = model;
    try {
      await model[operation]();
      const feedback = model.snapshot().feedback;
      if (feedback && operation === 'discoverAll' && pending.current === model)
        void bridge.message(feedback.outcome === 'completed' ? 'success' : 'error', feedback.message);
    } finally {
      if (pending.current === model) pending.current = null;
      void model.dispose();
    }
  };
  const discover = () => { void refresh('discoverAll'); };
  const devices = useDeviceSnapshot(context.devices, context.signal);
  const observation = useDirectoryObservation(context);
  const unavailable = !context.devices || observation.status === 'unavailable';
  const confirmed = observation.status === 'confirmed';
  const reference = targetReference(instance.snapshot().target);
  const provider = devices.providers.find((entry) => entry.id === reference?.providerId && entry.generation === reference.generation) ?? null;
  const selected = sameDevice(devices.selected?.reference ?? null, reference) && sameDevice(devices.selection, reference) ? devices.selected : null;
  const rows = headerRows(devices);
  const ready = !unavailable && rows.length > 0 && (confirmed || observation.status === 'unconfirmed');
  const title = unavailable ? '当前宿主未提供设备列表'
    : observation.status === 'pending' ? '正在读取设备列表'
    : observation.status === 'failed' ? '设备列表读取失败'
    : !confirmed ? '设备列表尚未确认'
    : !devices.providers.length ? '还没有可用的设备提供者'
    : '还没有发现设备';
  const description = unavailable ? '请核对当前宿主与设备插件的版本。'
    : observation.status === 'pending' ? '正在读取提供者与已有设备，完成后可选择设备。'
    : observation.status === 'failed' ? observation.message ?? '请刷新设备列表后重试。'
    : !confirmed ? '刷新列表以查看当前提供者与已有设备。'
    : !devices.providers.length ? '在市场的「已安装」中检查设备插件的启用状态和依赖。'
    : '连接一台设备，或重新发现已连接的设备。';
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
      }
    };
    const release = instance.subscribeVisibility(synchronize);
    try { synchronize(instance.snapshot().visible); }
    catch (error) { disposed = true; void release(); throw error; }
    return () => { disposed = true; void release(); };
  }, [context, instance]);
  const ownsHeader = visible && instance.snapshot().instanceId === DEVICE_WORKBENCH_INSTANCE_ID;
  const initial = !reference;
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || initial || !visible) return;
    const invoke = (event: Event) => {
      const button = event.target;
      if (!(button instanceof HTMLButtonElement)) return;
      const action = (event as CustomEvent<string>).detail;
      if (action === 'switch') toggle(button);
      else if (action === 'connect') { close(); setConnectionOpen(true); }
      else if (action !== 'discover' || !bridge.discover()) return;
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
    if (capabilitiesOpen || (initial && !ready)) return bridge.expose(null);
    return bridge.expose({ initial, expanded, toggle: initial ? () => search.current?.focus() : toggle,
      connect: () => { close(); setConnectionOpen(true); } });
  }, [bridge, ownsHeader, capabilitiesOpen, ready, expanded, toggle, close, instance, initial]);
  const showPane = context.extensions ? (pane: 'params' | 'apps') => {
    context.extensions?.emitEvent(DEVICE_WORKBENCH_PANE_EVENT, { screenInstanceId: children.screenInstanceId, pane });
    setCapabilitiesOpen(false);
  } : undefined;
  return <section data-product-page="devices" aria-label="设备工作台" className="@container/device relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-card text-ink">
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col @min-[840px]/device:flex-row">
    {reference ? <DeviceInspector actionRef={actionRef} context={context} devices={devices} reference={reference} selected={selected} provider={provider} instance={instance}
        controls={bridge} expanded={expanded} toggle={toggle} close={close} discover={discover} openCapabilities={() => setCapabilitiesOpen(true)} />
      : ready ? <DeviceSwitcher devices={devices} reference={null} controls={bridge} instance={instance} close={close}
          discover={discover} expanded={visible} search={search} connect={() => setConnectionOpen(true)} />
      : <aside aria-label="设备选择" className={ui.cn(inspectorLayout, '@max-[840px]/device:h-[64%]')}>
        <div className="shrink-0">
          <div className="flex items-center justify-between text-sm font-medium text-studio-legend">
            <span>设备工作台</span>
          </div>
          <h2 className="mt-2 text-[22px] font-bold leading-tight tracking-tight @min-[840px]/device:text-[34px] @min-[1100px]/device:text-[48px]">选择设备</h2>
        </div>
        <div className="space-y-5 border-t border-hairline pt-5">
        <div role={observation.status === 'failed' ? 'alert' : 'status'} className="min-w-0 space-y-1.5 wrap-anywhere"><h3 className="text-lg font-semibold text-ink">{title}</h3>
          <p className="text-[14px] leading-6 text-body">{description}</p>
          {observation.status === 'failed' && observation.logId && <p className="select-all font-mono text-[12px] text-faint">日志 ID：{observation.logId}</p>}</div>
        <div className="flex flex-wrap gap-2">{!unavailable && (!confirmed || devices.providers.length > 0) ? <button type="button" onClick={confirmed ? discover : () => void refresh('refresh')} className="rounded-lg bg-studio-action-soft px-4 py-2.5 text-[14px] font-semibold text-studio-action-ink hover:bg-primary hover:text-primary-foreground focus-visible:outline-ring">
            {confirmed ? '重新发现' : '刷新设备列表'}
          </button>
          : confirmed && <a href="#/marketplace" className="rounded-lg bg-studio-action-soft px-4 py-2.5 text-[14px] font-semibold text-studio-action-ink hover:bg-primary hover:text-primary-foreground focus-visible:outline-ring">检查插件</a>}
          <button type="button" disabled={unavailable} onClick={() => setConnectionOpen(true)} className="rounded-lg border border-hairline bg-card px-4 py-2.5 text-[14px] font-medium text-body hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50">连接设备</button></div>
        </div>
      </aside>}
      {(reference || !ready) && <div ref={canvasRef} aria-label="设备画布" className="relative mx-3 mb-3 flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl bg-studio-scope @min-[840px]/device:mb-4 @min-[840px]/device:ml-0 @min-[840px]/device:mr-4 @min-[1100px]/device:mb-6 @min-[1100px]/device:mr-6">
        {reference ? <WorkbenchChild instanceId={children.screenInstanceId} context={context} ui={children.ui} /> : <IdleCanvas />}
      </div>}
    </div>
    <WorkbenchDialog open={connectionOpen} onOpenChange={setConnectionOpen} title="连接与断开设备" description="通过当前运行的设备提供者连接地址，任务完成后刷新观测。">
      <WorkbenchTools kind="connection" context={context} reference={reference} provider={provider} />
    </WorkbenchDialog>
    <WorkbenchDialog open={capabilitiesOpen} onOpenChange={setCapabilitiesOpen} title={selected?.model ?? reference?.localId ?? '设备能力'} description="按提供者声明调用实际能力；写入操作提交后不可回滚。" side="right">
      <WorkbenchTools kind="capabilities" context={context} reference={reference} provider={provider} onShowPane={showPane} />
    </WorkbenchDialog>
  </section>;
}

function IdleCanvas() {
  return <div className="flex flex-1 flex-col items-center justify-center gap-4 text-studio-legend">
    <svg aria-hidden="true" viewBox="0 0 160 280" fill="none" className="h-[48%] max-h-[336px] max-w-[80%] stroke-studio-grid">
      <path d="M1 20V1h19 M140 1h19v19 M1 260v19h19 M140 279h19v-19" strokeWidth="2" />
      <rect x="19" y="13" width="122" height="254" rx="21" className="fill-card/80" />
      <path d="M66 23h28 M61 256h38" strokeWidth="3" strokeLinecap="round" />
      <path d="M70 140h20 M80 130v20" className="stroke-studio-trace" />
    </svg>
    <span className="text-sm">等待选择设备</span>
  </div>;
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
