import type { DeviceSnapshot, Dispose, HostContext } from '@deviceforge/plugin-sdk';
import { DEVICE_WORKBENCH_VIEW_ID, sameDevice } from './contracts.ts';
import { DEVICE_PROFILES } from './profiles.ts';

export const DEVICE_NAME = 'device.name';

export function deviceNameAvailability(snapshot?: DeviceSnapshot) {
  if (!snapshot?.selection) return { available: false, reason: 'missing_context' };
  const { selected, selection, providers } = snapshot;
  if (!selected || !sameDevice(selected.reference, selection) || selected.state !== 'online' ||
      !providers.some(provider => provider.id === selection.providerId && provider.generation === selection.generation))
    return { available: false, reason: 'no_data' };
  return { available: true };
}

export function registerDeviceName(context: HostContext): Dispose {
  const { navigation, devices } = context;
  const declaration = {
    id: DEVICE_NAME, title: '设备名称', type: 'text', publicAnchor: true,
    sources: [{ kind: 'point' as const, ...DEVICE_PROFILES, title: '设备名称解析', keywords: ['设备别名', '设备资料'] }],
    pageId: 'deviceforge_devices.page', path: ['工作台', '设备', '当前设备'],
    parentLocationId: 'view:' + DEVICE_WORKBENCH_VIEW_ID,
    availability: () => deviceNameAvailability(devices?.snapshot()),
  };
  const handle = navigation?.registerControl?.(declaration);
  if (!handle) return () => {};
  const stop = devices?.subscribe(() => navigation?.invalidateControls?.());
  return async () => {
    try { await stop?.(); }
    finally { await handle.dispose(); }
  };
}
