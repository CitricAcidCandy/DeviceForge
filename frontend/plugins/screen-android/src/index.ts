import type { DeviceRef, HostContext, WebPlugin } from '@deviceforge/plugin-sdk';
import type { SessionScreenSource } from '@deviceforge/business-kit/media';
import { DEVICE_TASKS_POINT, SHARED_SCREEN_SOURCES, registerMirrorStatus, registerScreenSource, sameDevice } from '@deviceforge/devices/model';
import { androidMirrorStatus } from './status.ts';
import { createAndroidMedia } from './media.ts';
import { androidTarget } from './target.ts';

function source(context: HostContext, signal: AbortSignal, reference: DeviceRef | null): SessionScreenSource {
  return {
    kind: 'media-session', version: 1, signal,
    connect(view, sharedTarget) {
      const lifetime = AbortSignal.any([signal, view, context.signal]);
      lifetime.throwIfAborted();
      if (reference && !sameDevice(reference, androidTarget(context.devices!.snapshot()))) throw new Error('投屏设备已变化');
      return createAndroidMedia(context, lifetime, reference, sharedTarget);
    },
  };
}

export default function android(identity: Pick<WebPlugin, 'id' | 'version' | 'apiVersion'>): WebPlugin {
  return { ...identity, panels: [], async activate(context) {
    const points = context.extensions?.points, devices = context.devices;
    if (!points || !devices || !context.transport || !context.artifacts || !context.onCleanup)
      throw new Error('Android 画面需要设备、传输、产物、清理和扩展点能力');
    registerMirrorStatus(context, identity.id, androidTarget, (_, signal) => androidMirrorStatus(context, signal));
    const shared = points.contribute({ id: identity.id + '.shared', point: SHARED_SCREEN_SOURCES,
      data: { legacy: true }, payload: source(context, context.signal, null) });
    const tasks = points.contribute({ id: identity.id + '.task-operations',
      point: DEVICE_TASKS_POINT, mode: 'append',
      data: { operations: ['runtime.status', 'record', 'open', 'open_webrtc'].map(action => 'plugin.mirroring.' + action) } });
    context.onDispose(async () => { await Promise.all([shared.dispose(), tasks.dispose()]); });
    registerScreenSource(context, identity.id + '.screen', snapshot => {
      const reference = androidTarget(snapshot);
      return reference && { reference, create: signal => source(context, signal, reference) };
    });
  } };
}
