import type { DeviceProviderInfo, DeviceRef, DeviceSnapshot } from '@deviceforge/plugin-sdk';
import { sameDevice } from '@deviceforge/devices/model';

export function supportsProvider(providers: readonly DeviceProviderInfo[], selection: DeviceRef) {
  const provider = providers.find(p => p.id === selection.providerId && p.generation === selection.generation);
  return provider?.definition.platform === 'android' && provider.definition.capabilities.some(c =>
    c.id === 'screenshot' && c.version === 1 && c.scope === 'device' && c.access === 'write' && c.operation === 'plugin.android-device.screenshot');
}

export function androidTarget({ selection, selected, providers }: DeviceSnapshot) {
  if (!selection || selected?.state !== 'online' || !sameDevice(selection, selected.reference)) return null;
  return supportsProvider(providers, selection) && selected.capabilities.some(c =>
    c.id === 'screenshot' && c.version === 1 && c.available) ? selection : null;
}
