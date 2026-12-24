import type { DeviceRef, DeviceSnapshot, HostContext } from '@deviceforge/plugin-sdk';
import { sameDevice, type MirrorStatus } from '@deviceforge/devices/model';
import { isRecord } from '@deviceforge/business-kit/api';
import { harmonyTarget, invokeHarmony } from './control.ts';
import type { HarmonyDebug } from './debug.ts';
import { decoderMode, unsupportedVideo } from './video.ts';

export function hasMirrorStatus(snapshot: DeviceSnapshot, reference: DeviceRef) {
  return snapshot.providers.some(provider => provider.id === reference.providerId && provider.generation === reference.generation &&
    provider.definition.capabilities.some(c => c.id === 'mirror.status' && c.version === 1 && c.scope === 'provider' &&
      c.access === 'read' && c.operation === 'plugin.harmony-device.mirror.status'));
}

export async function mirrorStatus(context: HostContext, reference: DeviceRef, signal: AbortSignal, debug?: HarmonyDebug, onTouchSupport?: (keyboard: boolean) => void): Promise<MirrorStatus> {
  const report = debug?.(reference);
  report?.({ dependencies: '检查中' });
  try {
    const status = await checkStatus(context, reference, signal, onTouchSupport);
    report?.({ dependencies: status.ready === true ? '已就绪' : status.ready === false ? '不可用' : '未声明' });
    return status;
  } catch (error) {
    report?.({ dependencies: signal.aborted ? '已取消' : '检查失败' });
    throw error;
  }
}

async function checkStatus(context: HostContext, reference: DeviceRef, signal: AbortSignal, onTouchSupport?: (keyboard: boolean) => void): Promise<MirrorStatus> {
  const { devices, transport } = context;
  if (!devices) throw new Error('设备服务不可用');
  const revoked = new AbortController();
  const active = AbortSignal.any([signal, context.signal, revoked.signal]);
  const verify = () => {
    const snapshot = devices.snapshot();
    if (!sameDevice(harmonyTarget(snapshot)?.reference ?? null, reference) || !hasMirrorStatus(snapshot, reference))
      revoked.abort(new Error('投屏设备或能力已变化'));
  };
  active.throwIfAborted();
  const snapshot = devices.snapshot();
  if (!sameDevice(harmonyTarget(snapshot)?.reference ?? null, reference)) throw new Error('投屏设备已变化');
  if (!transport || !context.onCleanup) return { ready: false, reason: '当前宿主缺少投屏会话能力' };
  if (!decoderMode()) return { ready: false, reason: unsupportedVideo() };
  if (!hasMirrorStatus(snapshot, reference)) return { ready: null, reason: '当前鸿蒙服务端未声明投屏依赖检查' };
  const unsubscribe = devices.subscribe(verify);
  try {
    const { data } = await transport.request({ path: '/api/v2/session-definitions' }, active);
    verify();
    active.throwIfAborted();
    if (!isRecord(data) || !Array.isArray(data.sessions) || !data.sessions.some(s => isRecord(s) && s.id === 'plugin.harmony-device.mirror'))
      return { ready: false, reason: '鸿蒙投屏会话未注册' };
    const { result, artifacts } = await invokeHarmony(context, reference, active, 'mirror.status');
    verify();
    active.throwIfAborted();
    if (artifacts.length || !isRecord(result) || typeof result.ready !== 'boolean' ||
      (result.ready ? result.reason !== null : typeof result.reason !== 'string' || !result.reason.trim()))
      throw new Error('鸿蒙投屏依赖检查结果无效');
    if (result.ready && result.touch_protocol === 1) onTouchSupport?.(result.keyboard_protocol === 1);
    return result.ready ? { ready: true, reason: null } : { ready: false, reason: String(result.reason) };
  } finally { await unsubscribe(); }
}
