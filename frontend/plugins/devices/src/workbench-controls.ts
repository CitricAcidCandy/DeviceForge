import type { DeviceRef, HostContext } from '@deviceforge/plugin-sdk';
import { DEVICES_PLUGIN_ID, sameDevice } from './contracts.ts';
import { createDeviceHeader } from './header-model.ts';

interface WorkbenchActions {
  readonly initial: boolean;
  readonly expanded: boolean;
  readonly toggle: (origin: HTMLButtonElement) => void;
  readonly connect: () => void;
}

interface WorkbenchHeader {
  readonly actions: WorkbenchActions | null;
}

export function createWorkbenchControls(context: HostContext) {
  const listeners = new Set<() => void>();
  let current: WorkbenchHeader | null = null;
  let presentation: (() => void) | undefined;
  let visiblePresentation: (() => void) | undefined;
  // 归属插件生命周期，顶栏视图重挂载不撤销正在进行的扫描。
  let headerModel: ReturnType<typeof createDeviceHeader> | null = null;
  let discoveryState = { pending: false, progress: '', error: '', logId: null as string | null, notice: '' };
  function ensureHeader() {
    if (headerModel || !context.devices || context.signal.aborted) return headerModel;
    headerModel = createDeviceHeader(context);
    headerModel.subscribe(updateDiscovery);
    return headerModel;
  }
  function updateDiscovery() {
    if (!headerModel) return;
    const { pending, progress: scanning, feedback } = headerModel.snapshot();
    const progress = feedback?.outcome === 'cancelled' ? feedback.message : scanning;
    const failed = feedback?.outcome === 'failed' || feedback?.outcome === 'partial';
    const error = failed ? feedback.message : '';
    const logId = failed ? feedback.logId : null;
    if (discoveryState.pending === pending && discoveryState.progress === progress &&
        discoveryState.error === error && discoveryState.logId === logId) return;
    discoveryState = { pending, progress, error, logId, notice: '' };
    for (const notify of listeners) notify();
  }
  function publish(header: WorkbenchHeader | null) {
    current = header;
    for (const notify of listeners) notify();
  }
  async function message(level: 'success' | 'error', title: string) {
    if (!context.services || context.signal.aborted) return false;
    try {
      await context.services.call({ id: 'host.message', version: '1' }, { action: 'publish', level, title }, context.signal);
      return true;
    } catch { return false; }
  }
  return {
    // 外壳切页前记下导航；已显示但仍等首读的工作台则立即接收。
    registerPresenter() {
      return context.navigation?.registerPresenter((request, signal) => {
        if (request.pluginId !== DEVICES_PLUGIN_ID || request.route !== '/devices' || signal.aborted) return;
        if (visiblePresentation) return visiblePresentation();
        // The header can commit before the lazy workbench. Do not acknowledge a wrapper mount.
        return new Promise<void>(resolve => {
          const finish = () => {
            if (presentation === finish) presentation = undefined;
            signal.removeEventListener('abort', finish);
            resolve();
          };
          presentation?.();
          presentation = finish;
          signal.addEventListener('abort', finish, { once: true });
        });
      });
    },
    onPresentation(skip: () => void) {
      visiblePresentation = skip;
      if (presentation) { skip(); presentation(); }
      return () => { if (visiblePresentation === skip) visiblePresentation = undefined; };
    },
    get headerModel() { return ensureHeader(); },
    releaseHeader() { headerModel?.dispose(); headerModel = null; },
    discoverySnapshot: () => discoveryState,
    cancelDiscovery: () => headerModel?.cancel(),
    async discover(source: 'automatic' | 'manual' = 'manual') {
      const model = ensureHeader();
      if (!model || context.signal.aborted || model.snapshot().pending) return;
      await model.discover();
      if (model !== headerModel) return;
      const { feedback } = model.snapshot();
      if (source === 'automatic' || !feedback || feedback.outcome === 'cancelled' || context.signal.aborted) return;
      const completed = discoveryState;
      const sent = await message(feedback.outcome === 'completed' ? 'success' : 'error', feedback.message);
      if (!sent && discoveryState === completed && !context.signal.aborted) {
        discoveryState = { ...completed, notice: feedback.message };
        for (const notify of listeners) notify();
      }
    },
    snapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    expose(actions: WorkbenchActions | null) {
      const header = { actions };
      publish(header);
      return () => { if (current === header) publish(null); };
    },
    message,
    select(previous: DeviceRef | null, target: DeviceRef | null): boolean {
      if (!context.devices || context.signal.aborted) return false;
      const devices = context.devices;
      const latest = devices.snapshot();
      if (!sameDevice(previous, latest.selection) || sameDevice(previous, target)) return false;
      if (target && (!latest.providers.some((provider) => provider.id === target.providerId && provider.generation === target.generation) ||
          !latest.directories.some(({ provider, devices }) => provider.id === target.providerId && provider.generation === target.generation &&
            devices.some((device) => sameDevice(device.reference, target) && device.state === 'online')))) return false;
      devices.select(target);
      return !context.signal.aborted && sameDevice(devices.snapshot().selection, target);
    },
  };
}

export type WorkbenchControls = ReturnType<typeof createWorkbenchControls>;
