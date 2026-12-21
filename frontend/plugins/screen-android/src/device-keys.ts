import { withSelectedDevice } from '@deviceforge/business-kit/platform';
import type { DeviceSnapshot, DeviceRef, HostContext, DeviceAccess } from '@deviceforge/plugin-sdk';
import { sameDevice } from '@deviceforge/devices/model';
import { createJobRunner } from '@deviceforge/business-kit/jobs';

type Directory = DeviceSnapshot;

export function androidInput(directory: Directory) {
  const { selected, selection } = directory;
  if (!selection || selected?.state !== 'online' || !selected.capabilities.some((entry) =>
    entry.id === 'input' && entry.version === 1 && entry.available)) return;
  const provider = directory.providers.find((item) => item.id === selection.providerId && item.generation === selection.generation);
  return provider?.definition.capabilities.find((entry) => entry.id === 'input' && entry.version === 1 &&
    entry.scope === 'device' && entry.operation === 'plugin.android-device.input');
}

export function sendAndroidKey(services: { context: HostContext; devices: DeviceAccess }, target: DeviceRef, code: number, signal: AbortSignal) {
  return withSelectedDevice(services, signal, async (reference, active) => {
    const input = androidInput(services.devices.snapshot());
    if (!input || !sameDevice(reference, target)) throw new Error('当前设备或输入能力已变化');
    const runner = createJobRunner({
      submit: (_, __, requestSignal) => services.devices.invoke({
        providerId: reference.providerId, generation: reference.generation, deviceId: reference.localId,
        capability: input.id, version: input.version, input: { action: { kind: 'keyevent', key_code: code } },
      }, requestSignal),
      getJob: services.context.getJob,
      cancelJob: services.context.cancelJob,
    });
    try { return await runner.execute(input.operation, {}, active, (result) => result); }
    finally { runner.dispose(); }
  });
}
