import { hostUi } from '@deviceforge/plugin-sdk';
import type { DeviceRef, DeviceSnapshot, HostContext, PointAccess, ProvidedDevice } from '@deviceforge/plugin-sdk';
import { deviceIdentity } from './contracts.ts';

export const DEVICE_PROFILES = { id: 'deviceforge_devices.profiles', version: '1' } as const;
const fields = ['alias', 'manufacturer', 'model', 'system', 'cpu', 'architecture', 'memory', 'type'] as const;
export type DeviceProfile = Partial<Record<typeof fields[number], string>>;
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

// 仅渲染时读取本地 payload。按扩展点顺序使用首个有效贡献，严格区分提供者和代次。
function profileIndex(payloads: readonly unknown[]) {
  const result = new Map<string, DeviceProfile>();
  for (const payload of payloads) {
    if (!Array.isArray(payload)) continue;
    for (const row of payload) {
      if (!isRecord(row) || !isRecord(row.reference) || !isRecord(row.profile)) continue;
      const { providerId, generation, localId } = row.reference;
      if (typeof providerId !== 'string' || typeof generation !== 'string' || typeof localId !== 'string') continue;
      const key = deviceIdentity({ providerId, generation, localId });
      if (result.has(key)) continue;
      const profile: DeviceProfile = {};
      for (const field of fields) {
        const value = row.profile[field];
        if (typeof value === 'string' && value.trim() && value.length <= 160) profile[field] = value.trim();
      }
      if (Object.keys(profile).length) result.set(key, profile);
    }
  }
  return result;
}

const emptyProfiles = profileIndex([]);

function profileReader(points?: PointAccess, signal?: AbortSignal) {
  let last: unknown[] = [], profiles = profileIndex(last);
  return () => {
    // React 在作用域撤销与组件卸载之间仍可能补读快照。
    if (signal?.aborted) return emptyProfiles;
    const current = (points?.list?.(DEVICE_PROFILES) ?? []).filter(item => item.state === 'active').map(item => item.payload);
    if (last.length !== current.length || current.some((value, i) => value !== last[i])) {
      profiles = profileIndex(current);
      last = current;
    }
    return profiles;
  };
}

export function useProfiles(context?: HostContext) {
  const { useMemo, useSyncExternalStore } = hostUi().React;
  const points = context?.extensions?.points;
  const signal = context?.signal;
  const read = useMemo(() => profileReader(points, signal), [points, signal]);
  const subscribe = useMemo(() => (refresh: () => void) => {
    if (signal?.aborted) return () => {};
    const stop = points?.subscribe?.(refresh);
    return () => { void stop?.(); };
  }, [points, signal]);
  const profiles = useSyncExternalStore(subscribe, read, read);
  return (reference: DeviceRef) => profiles.get(deviceIdentity(reference));
}

export function profileDetails(info?: DeviceProfile, originalModel?: string | null) {
  return {
    model: [info?.manufacturer, info?.model || (info?.alias && originalModel)].filter(Boolean).join(' '),
    hardware: [info?.cpu, info?.architecture, info?.memory].filter(Boolean).join(' · '),
  };
}

// 旧版目录及顶栏只消费标题。复制显示模型，不改宿主快照和选择引用。
export function useDisplaySnapshot(context: HostContext | undefined, snapshot: DeviceSnapshot): DeviceSnapshot {
  const getProfile = useProfiles(context);
  const decorate = (device: ProvidedDevice) => {
    const alias = getProfile(device.reference)?.alias;
    return alias ? { ...device, model: alias, originalModel: device.model } : device;
  };
  return { ...snapshot, selected: snapshot.selected && decorate(snapshot.selected),
    directories: snapshot.directories.map(row => ({ ...row, devices: row.devices.map(decorate) })) };
}
