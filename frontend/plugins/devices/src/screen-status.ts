import type { DeviceRef, DeviceSnapshot, HostContext } from '@deviceforge/plugin-sdk';
import { sameDevice } from './contracts.ts';

/** 从当前画面贡献的 provider.pluginId 派生。调用前应确认服务目录中存在该版本。 */
export function mirrorStatusService(pluginId: string) {
  return { id: pluginId + '.mirror.status', version: '1' } as const;
}

export type MirrorStatus = { ready: true; reason: null } | { ready: false | null; reason: string };

/** 每个来源只登记自己的服务。旧宿主缺少服务接口时仍可正常贡献画面。 */
export function registerMirrorStatus(context: HostContext, pluginId: string,
  target: (snapshot: DeviceSnapshot) => DeviceRef | null,
  check: (reference: DeviceRef, signal: AbortSignal) => Promise<MirrorStatus>) {
  const { extensions, devices } = context;
  if (!extensions?.register || !devices) return;
  const lifetime = new AbortController();
  const release = extensions.register({ services: [{
    ...mirrorStatusService(pluginId),
    async invoke(value, _context, signal) {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3 || typeof value.providerId !== 'string' ||
        typeof value.generation !== 'string' || typeof value.localId !== 'string' ||
        !value.providerId || !value.generation || !value.localId) throw new Error('需要完整的设备引用');
      const reference = { providerId: value.providerId, generation: value.generation, localId: value.localId };
      const changed = new AbortController();
      const active = AbortSignal.any([context.signal, signal, lifetime.signal, changed.signal]);
      const verify = () => {
        if (!sameDevice(reference, target(devices.snapshot()))) changed.abort(new Error('投屏设备或能力已变化'));
      };
      active.throwIfAborted();
      const unsubscribe = devices.subscribe(verify);
      let cancel: () => void;
      const pending = new Promise<MirrorStatus>((resolve, reject) => {
        cancel = () => reject(active.reason);
        verify();
        active.throwIfAborted();
        active.addEventListener('abort', cancel, { once: true });
        check(reference, active).then(resolve, reject);
      });
      try {
        const data = await pending;
        verify();
        active.throwIfAborted();
        return { data, logId: null };
      } finally {
        active.removeEventListener('abort', cancel!);
        await unsubscribe();
      }
    },
  }] });
  context.onDispose(() => { lifetime.abort(); return release(); });
}
