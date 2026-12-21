import { capabilityGate, deviceAction, executeDeviceTask } from '@deviceforge/business-kit/device';
import { decodeArtifactEnvelope, downloadPublishedArtifact } from '@deviceforge/business-kit/jobs';
import { isRecord } from '@deviceforge/business-kit/api';
import { sameDevice } from '@deviceforge/devices/model';
import { androidTarget, supportsProvider } from './target.ts';
import type { DeviceRef, HostContext, PluginTransport } from '@deviceforge/plugin-sdk';
import { createInstaller } from './install-package.ts';
import { createPublicGateway, createOperationSource } from '@deviceforge/business-kit/platform';
import { createSessionGateway } from './session/gateway.ts';
import { createPluginRecovery } from './features/plugin-recovery/index.ts';
import { recoveryClient } from './session/index.ts';
import { createMirroringStreaming, createWebRtcMirroring } from './features/mirroring-streaming/index.ts';
import { createMirroring } from './features/mirroring/index.ts';
import { createMediaDisplay } from './display.ts';

import type { DeviceMediaSession } from '@deviceforge/business-kit/media';
import { androidInput, sendAndroidKey } from './device-keys.ts';
import { createMediaKeyboardControl } from './media-keyboard.ts';

export function createAndroidMedia(context: HostContext, lifetime: AbortSignal, reference: DeviceRef | null, sharedTarget?: DeviceRef): DeviceMediaSession {
  const { devices, artifacts, transport, onCleanup } = context;
  if (!devices || !artifacts || !transport || !onCleanup) throw new Error('缺少投屏依赖');
  const operations = createOperationSource(context);
  const jobs = createPublicGateway(context);
  const recovery = createPluginRecovery(recoveryClient(transport), 'mirroring');
  const mediaDisplay = createMediaDisplay();
  const gateway = createSessionGateway(transport);
  // 撤销后只有已持有会话的 release 可使用清理通道，普通请求仍受原作用域约束。
  let closing = false;
  // 旧请求可先于 onCleanup 收到中止。等清理通道就绪再释放，避免复用已撤销的传输。
  let allowRelease!: (transport: Pick<PluginTransport, 'request'> | undefined) => void;
  const cleanupReady = new Promise<Pick<PluginTransport, 'request'> | undefined>(resolve => { allowRelease = resolve; });
  const checkLocal = (id: unknown) => {
    lifetime.throwIfAborted();
    if (!reference || id !== reference.localId || !sameDevice(reference, androidTarget(devices.snapshot())))
      throw new Error('投屏设备已变化');
  };
  const sessions: typeof gateway = { ...gateway, async open(input, signal) {
    const active = AbortSignal.any([signal, lifetime]);
    active.throwIfAborted();
    const id = isRecord(input.input) ? input.input.device_id : undefined;
    if (reference) checkLocal(id);
    else if (sharedTarget) {
      // 分享页不应改变接收方的选机。仅核对发布时的设备提供者和代次。
      const { data } = await devices.refreshProviders(active);
      if (id !== sharedTarget.localId || !supportsProvider(data, sharedTarget))
        throw new Error('分享设备提供者已变化，请重新生成链接');
    }
    return gateway.open(input, active);
  }, async release(id: string, signal: AbortSignal) {
    if (!closing && !context.signal.aborted && !lifetime.aborted) return gateway.release(id, signal);
    const cleanup = await cleanupReady;
    if (!cleanup) throw new Error('宿主不支持投屏会话清理');
    return createSessionGateway(cleanup).release(id, signal);
  } };
  const mirroringStreaming = createMirroringStreaming(sessions, { sink: mediaDisplay.sink });
  const webRtcMirroring = createWebRtcMirroring(sessions);
  const mirroring = createMirroring(jobs, artifacts, { operations: { list: context.listOperations } });
  const logs = () => capabilityGate(devices.snapshot(), operations.snapshot().result?.data ?? [], 'logcat');
  const deviceLogs = {
    available: () => !lifetime.aborted && !!logs().capability,
    async download(target: DeviceRef, signal: AbortSignal) {
      checkLocal(target.localId);
      if (!sameDevice(target, reference)) throw new Error('日志设备已变化');
      const active = AbortSignal.any([signal, lifetime]);
      const result = await executeDeviceTask({ context, devices, operations }, 'logcat', deviceAction(target, logs(), {}), active,
        (value, logId) => decodeArtifactEnvelope(value, '缓存日志', logId));
      const file = await downloadPublishedArtifact(artifacts, result.data, 'logcat.txt', active);
      return file.data;
    },
  };
  const release = onCleanup(async scope => {
    closing = true;
    allowRelease(scope.transport);
    operations.dispose();
    recovery.dispose();
    mirroring.dispose();
    try {
      const results = await Promise.allSettled([webRtcMirroring.dispose(),
        mirroringStreaming.snapshot().session ? mirroringStreaming.release(scope.signal) : undefined]);
      const failed = results.find(r => r.status === 'rejected');
      if (failed) throw failed.reason;
    } finally {
      mirroringStreaming.dispose();
      await mediaDisplay.dispose();
    }
  });
  let released: Promise<void> | undefined;
  const close = () => { closing = true; return released ??= Promise.resolve(release()); };
  const abort = () => { void Promise.resolve(close()).catch(() => {}); };
  lifetime.addEventListener('abort', abort, { once: true });
  return {
    identifiers: { provider: 'mirroring', apps: 'android-packages', record: 'plugin.mirroring.record',
      stream: 'plugin.mirroring.open', interactive: 'plugin.mirroring.open_webrtc' },
    keyCodes: { '返回': 4, '主屏': 3, '最近任务': 187, '音量减': 25, '音量加': 24, '静音': 164,
      '锁屏': 223, '通知': 83, '菜单': 82, '电源': 26 } as const,
    keyboard: createMediaKeyboardControl,
    hasInput: () => !!reference && !lifetime.aborted && sameDevice(reference, androidTarget(devices.snapshot())) && !!androidInput(devices.snapshot()),
    async press(code, signal) {
      if (!reference) throw new Error('分享画面不支持本地设备按键');
      return sendAndroidKey({ context, devices }, reference, code, AbortSignal.any([signal, lifetime]));
    },
    operations, ...(reference ? { deviceLogs, installer: createInstaller(context, operations, lifetime) } : {}),
    recovery, mirroringStreaming, webRtcMirroring, mediaDisplay,
    mirroring: { ...mirroring, async record(input, signal) {
      checkLocal(input.device_id);
      return mirroring.record(input, AbortSignal.any([signal, lifetime]));
    } },
    get closing() { return closing; },
    dispose() { lifetime.removeEventListener('abort', abort); return close(); },
  };
}
