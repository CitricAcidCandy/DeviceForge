import type { DeviceAccess, DeviceSnapshot, Dispose, HostContext } from '@deviceforge/plugin-sdk';
import { deviceIdentity } from './contracts.ts';
import { discoverDevices, errorLog } from './discovery.ts';
import type { DiscoveryFailure as HeaderFailure } from './discovery.ts';
export type { HeaderFailure };
export interface DeviceHeaderState {
  readonly devices: DeviceSnapshot;
  readonly pending: boolean;
  readonly progress: string;
  readonly feedback: {
    readonly outcome: 'completed' | 'partial' | 'failed' | 'cancelled';
    readonly message: string;
    readonly logId: string | null;
    readonly details: readonly HeaderFailure[];
  } | null;
}
/** 顶栏只消费设备公开上下文；不创建宿主业务工厂，不自动发现或选择设备。 */
export function createDeviceHeader(context: HostContext, options: { readonly waitMs?: number } = {}) {
  if (!context.devices) throw new Error('设备顶栏需要公开设备目录能力');
  const devices: DeviceAccess = context.devices;
  const waitMs = options.waitMs ?? 30_000;
  if (!Number.isSafeInteger(waitMs) || waitMs < 1 || waitMs > 300_000) throw new Error('设备发现等待期限无效');
  const listeners = new Set<() => void>();
  let state: DeviceHeaderState = { devices: devices.snapshot(), pending: false, progress: '', feedback: null };
  let closed = false, active: AbortController | null = null;
  let pending: Promise<void> | null = null;
  function publish(change: Partial<DeviceHeaderState>) {
    if (closed || context.signal.aborted) return;
    state = Object.freeze({ ...state, ...change });
    for (const listener of [...listeners]) {
      try { listener(); } catch { /* 单个视图订阅不妨碍其他视图或独立操作。 */ }
    }
  }
  const releaseDevices = devices.subscribe((snapshot) => publish({ devices: snapshot }));
  function select(key: string | null): boolean {
    if (closed || context.signal.aborted) return false;
    if (key === null) { devices.select(null); return true; }
    const snapshot = devices.snapshot();
    const device = snapshot.directories.flatMap((entry) => entry.devices)
      .find((entry) => deviceIdentity(entry.reference) === key &&
        snapshot.providers.some((provider) => provider.id === entry.reference.providerId &&
          provider.generation === entry.reference.generation));
    if (!device) {
      publish({ feedback: { outcome: 'failed', message: '设备列表已变化，请重新选择设备', logId: null, details: [] } });
      return false;
    }
    devices.select(device.reference);
    return true;
  }
  function discover(): Promise<void> {
    if (closed || context.signal.aborted) return Promise.resolve();
    if (pending) return pending;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, context.signal]);
    const timer = setTimeout(() => controller.abort(new Error(state.progress + '，等待超时，请检查连接后重新发现')), waitMs);
    active = controller;
    const current = () => !closed && !context.signal.aborted && active === controller;
    const task = Promise.resolve().then(async () => {
      try {
        const feedback = await discoverDevices(devices, signal, (progress) => {
          if (current()) publish({ progress });
        });
        if (current() && !signal.aborted) {
          const snapshot = devices.snapshot();
          const failed = feedback.details.length;
          const message = feedback.outcome === 'partial'
            ? `已刷新 ${snapshot.providers.length - failed} 个提供者，${failed} 个发现失败。${feedback.message}`
            : feedback.message;
          publish({ pending: false, progress: '', devices: snapshot, feedback: { ...feedback, message } });
        }
      } catch (error) {
        if (current()) publish({ pending: false, progress: '', feedback: {
          outcome: 'failed', message: error instanceof Error ? error.message : '设备发现结果未确认',
          logId: errorLog(error), details: [],
        } });
      } finally {
        clearTimeout(timer);
        if (active === controller) { active = null; pending = null; }
      }
    });
    pending = task;
    publish({ pending: true, progress: '正在读取设备插件列表', feedback: null });
    return task;
  }
  function cancel() {
    const operation = active;
    if (!operation) return;
    active = null;
    pending = null;
    operation.abort(new Error('设备发现等待已取消'));
    publish({ pending: false, progress: '', feedback: {
      outcome: 'cancelled', message: '已取消等待，可重新发现设备', logId: null, details: [],
    } });
  }
  function dispose() {
    if (closed) return;
    closed = true;
    context.signal.removeEventListener('abort', dispose);
    active?.abort(new Error('设备顶栏已撤销'));
    active = null; pending = null;
    void releaseDevices();
    listeners.clear();
  }
  context.signal.addEventListener('abort', dispose, { once: true });
  if (context.signal.aborted) dispose();
  return {
    snapshot: () => state,
    subscribe(listener: () => void): Dispose { if (closed) return () => {}; listeners.add(listener); return () => { listeners.delete(listener); }; },
    select, discover, cancel, dispose,
  };
}
export type DeviceHeaderModel = ReturnType<typeof createDeviceHeader>;
