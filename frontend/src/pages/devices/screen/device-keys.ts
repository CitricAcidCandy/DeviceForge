import { withSelectedDevice } from '../../../app/product/device-target.ts';
import type { ProductServices } from '../../../app/product/services.ts';
import { createJobRunner } from '../../../shared/jobs/index.ts';

type Directory = ReturnType<ProductServices['runtime']['devices']['snapshot']>;

export function androidInput(directory: Directory) {
  const { selected, selection } = directory;
  if (!selection || selected?.state !== 'online' || !selected.capabilities.some((entry) =>
    entry.id === 'input' && entry.version === 1 && entry.available)) return;
  const provider = directory.providers.find((item) => item.id === selection.providerId && item.generation === selection.generation);
  return provider?.definition.capabilities.find((entry) => entry.id === 'input' && entry.version === 1 &&
    entry.scope === 'device' && entry.operation === 'plugin.android-device.input');
}

export function sendAndroidKey(services: ProductServices, target: string, code: number, signal: AbortSignal) {
  return withSelectedDevice(services, signal, async (reference, active) => {
    const input = androidInput(services.runtime.devices.snapshot());
    if (!input || JSON.stringify(reference) !== target) throw new Error('当前设备或输入能力已变化');
    const runner = createJobRunner({
      submit: (_, __, requestSignal) => services.runtime.devices.invoke({
        providerId: reference.providerId, generation: reference.generation, deviceId: reference.localId,
        capability: input.id, version: input.version, input: { action: { kind: 'keyevent', key_code: code } },
      }, requestSignal),
      getJob: services.runtime.tasks.get,
      cancelJob: services.runtime.tasks.cancel,
    });
    try { return await runner.execute(input.operation, {}, active, (result) => result); }
    finally { runner.dispose(); }
  });
}
