import type { DeviceRef, DeviceSnapshot, HostContext, WebPlugin } from '@deviceforge/plugin-sdk';
import { createJobRunner, decodeArtifactEnvelope, downloadPublishedArtifact } from '@deviceforge/business-kit/jobs';
import { withSelectedDevice } from '@deviceforge/business-kit/platform';
import { registerMirrorStatus, registerScreenSource, sameDevice, type DeviceScreenSource } from '@deviceforge/devices/model';

const operation = 'plugin.ios-device.screenshot';

function target({ selection, selected, providers }: DeviceSnapshot) {
  if (!selection || selected?.state !== 'online' || !sameDevice(selection, selected.reference)) return null;
  const provider = providers.find(p => p.id === selection.providerId && p.generation === selection.generation);
  if (provider?.definition.platform !== 'ios' || !provider.definition.capabilities.some(c =>
    c.id === 'screenshot' && c.version === 1 && c.scope === 'device' && c.access === 'write' && c.operation === operation)) return null;
  return selected.capabilities.some(c => c.id === 'screenshot' && c.version === 1 && c.available) ? selection : null;
}

function frames(context: HostContext, reference: DeviceRef, lifetime: AbortSignal): DeviceScreenSource {
  const { devices, artifacts } = context;
  if (!devices || !artifacts) throw new Error('缺少设备或产物接口');
  return {
    capture(signal) {
      return withSelectedDevice({ context, devices }, AbortSignal.any([signal, lifetime]), async (current, active) => {
        if (!sameDevice(reference, current) || !sameDevice(reference, target(devices.snapshot())))
          throw new Error('截图设备或能力已变化');
        const runner = createJobRunner({
          submit: (_, __, request) => devices.invoke({ providerId: current.providerId, generation: current.generation,
            deviceId: current.localId, capability: 'screenshot', version: 1, input: {} }, request),
          getJob: context.getJob, cancelJob: context.cancelJob,
        });
        try {
          const { data } = await runner.execute(operation, {}, active,
            (value, logId) => decodeArtifactEnvelope(value, 'iOS 截图', logId));
          const [file] = data.artifacts;
          if (data.artifacts.length !== 1 || file?.filename !== 'screenshot.png' || file.mediaType !== 'image/png')
            throw new Error('iOS 截图未返回预期的 PNG');
          active.throwIfAborted();
          const image = await downloadPublishedArtifact(artifacts, data, file.filename, active);
          active.throwIfAborted();
          return image.data;
        } finally { runner.dispose(); }
      });
    },
  };
}

export default function ios(identity: Pick<WebPlugin, 'id' | 'version' | 'apiVersion'>): WebPlugin {
  return { ...identity, panels: [], async activate(context) {
    const points = context.extensions?.points, devices = context.devices;
    if (!points || !devices || !context.artifacts) throw new Error('iOS 预览需要设备、产物与扩展点接口');
    registerMirrorStatus(context, identity.id, target, async () => ({
      ready: false, reason: '当前 iOS 画面插件仅支持按需截图，未提供实时投屏',
    }));
    registerScreenSource(context, identity.id + '.screen', snapshot => {
      const reference = target(snapshot);
      return reference && { reference, create: signal => frames(context, reference, signal) };
    });
  } };
}
