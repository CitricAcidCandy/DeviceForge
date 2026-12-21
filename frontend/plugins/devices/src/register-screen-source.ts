import type { DeviceRef, DeviceSnapshot, HostContext } from '@deviceforge/plugin-sdk';
import { DEVICE_SCREEN_SOURCES, deviceIdentity, deviceTarget, sameDevice, type ScreenSource } from './contracts.ts';

export interface ScreenBinding {
  readonly reference: DeviceRef;
  /** 同一设备的输入或视频能力变化时，传入新的标记以撤销旧来源。 */
  readonly revision?: string;
  create(lifetime: AbortSignal): ScreenSource;
}

/** 每个平台实例只贡献当前选机的来源。跨插件传递的只有扩展点数据与公开协议。 */
export function registerScreenSource(context: HostContext, id: string, resolve: (snapshot: DeviceSnapshot) => ScreenBinding | null) {
  const { devices } = context, points = context.extensions?.points;
  if (!devices || !points) throw new Error('画面来源需要设备与工作区扩展点');
  let handle: ReturnType<typeof points.contribute> | undefined;
  let current = '', owner: AbortController | undefined;
  const sync = () => {
    if (context.signal.aborted) return;
    const snapshot = devices.snapshot();
    const { selection, selected, providers } = snapshot;
    const active = selection && selected?.state === 'online' && sameDevice(selection, selected.reference) &&
      providers.some(p => p.id === selection.providerId && p.generation === selection.generation);
    const binding = active ? resolve(snapshot) : null;
    const match = binding && sameDevice(selection, binding.reference) ? binding : null;
    const key = match ? JSON.stringify([deviceIdentity(match.reference), match.revision]) : '';
    if (key === current) return;
    current = key;
    owner?.abort(new Error('设备或画面能力已变化'));
    if (!match) { void handle?.dispose(); handle = undefined; return; }
    owner = new AbortController();
    const entry = { id, point: DEVICE_SCREEN_SOURCES, data: deviceTarget(match.reference),
      payload: match.create(AbortSignal.any([context.signal, owner.signal])) };
    if (handle) handle.update(entry);
    else handle = points.contribute(entry);
  };
  const unsubscribe = devices.subscribe(sync);
  context.onDispose(async () => { owner?.abort(); await unsubscribe(); await handle?.dispose(); });
  sync();
}
