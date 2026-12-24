import type { DeviceRef, DeviceSnapshot, HostContext } from '@deviceforge/plugin-sdk';
import { sameDevice } from '@deviceforge/devices/model';
import { isRecord } from '@deviceforge/business-kit/api';
import { createJobRunner, decodeArtifactEnvelope, downloadPublishedArtifact } from '@deviceforge/business-kit/jobs';
import type { Gesture } from './gesture.ts';

// OpenHarmony Input Kit 的原生 KeyCode，直接交给 uitest uiInput keyEvent。
export const keys = { '返回': 2, '主屏': 1, '最近任务': 2210, '音量减': 17, '音量加': 16, '静音': 22, '电源': 18 } as const;
export type Input = Gesture | { kind: 'keyevent'; key_code: typeof keys[keyof typeof keys] }
  | { kind: 'focused_text'; text: string };

export function harmonyTarget({ selection, selected, providers }: DeviceSnapshot) {
  if (!selection || selected?.state !== 'online' || !sameDevice(selection, selected.reference)) return null;
  const provider = providers.find(p => p.id === selection.providerId && p.generation === selection.generation);
  if (provider?.definition.platform !== 'harmony') return null;
  const available = (id: 'screenshot' | 'input' | 'app.install' | 'debug.query') => provider.definition.capabilities.some(c =>
    c.scope === 'device' && c.access === (id === 'debug.query' ? 'read' : 'write') && c.id === id && c.version === 1 && c.operation === 'plugin.harmony-device.' + id) &&
    selected.capabilities.some(c => c.id === id && c.version === 1 && c.available);
  if (!available('screenshot')) return null;
  return { reference: selection, input: !!available('input'), install: !!available('app.install'), debug: available('debug.query') };
}

export function diagnostics(context: HostContext, reference: DeviceRef, lifetime: AbortSignal) {
  const queries = {
    '系统版本': 'param get const.ohos.fullname',
    '设备时间': 'date',
    '运行时长': 'uptime',
    'CPU 占用': 'hidumper --cpuusage',
    '内存详情': 'cat /proc/meminfo',
    '磁盘空间': 'df -h',
    '进程列表': 'ps -A',
    '应用包名': 'bm dump -a',
    '网络地址': 'ifconfig',
  };
  return {
    title: 'HDC',
    commands: Object.entries(queries).map(([label, command]) => ({
      label, command: 'hdc shell ' + command,
      async run(signal: AbortSignal) {
        const active = AbortSignal.any([signal, lifetime, context.signal]);
        active.throwIfAborted();
        const target = context.devices && harmonyTarget(context.devices.snapshot());
        if (!target?.debug || !sameDevice(reference, target.reference)) throw new Error('鸿蒙设备或能力已变化');
        const { result } = await invokeHarmony(context, reference, active, 'debug.query', command);
        if (!isRecord(result) || result.device_id !== reference.localId || result.command !== command || typeof result.output !== 'string')
          throw new Error('HDC 返回结果不匹配');
        return result.output;
      },
    })),
  };
}

export async function invokeHarmony(context: HostContext, reference: DeviceRef, active: AbortSignal,
  capability: 'input' | 'screenshot' | 'mirror.status' | 'debug.query', action?: Input | string) {
  const { devices } = context;
  if (!devices) throw new Error('设备服务不可用');
  const runner = createJobRunner({
    submit: (_, __, current) => devices.invoke({
      providerId: reference.providerId, generation: reference.generation,
      deviceId: capability === 'mirror.status' ? null : reference.localId,
      capability, version: 1,
      input: capability === 'debug.query' && typeof action === 'string' ? { command: action }
        : capability === 'input' && action && typeof action !== 'string' ? { action } : {},
    }, current),
    getJob: (id, current) => context.getJob(id, current),
    cancelJob: (id, current) => context.cancelJob(id, current),
  });
  try {
    const reply = await runner.execute('plugin.harmony-device.' + capability, {}, active,
      (value, logId) => decodeArtifactEnvelope(value, '鸿蒙设备', logId));
    active.throwIfAborted();
    return reply.data;
  } finally { runner.dispose(); }
}

export async function capture(context: HostContext, reference: DeviceRef, signal: AbortSignal, action?: Input, streaming = false) {
  const { devices, artifacts } = context;
  if (!devices || !artifacts) throw new Error('设备或产物服务不可用');
  const revoked = new AbortController();
  const active = AbortSignal.any([signal, context.signal, revoked.signal]);
  const valid = () => {
    const target = harmonyTarget(devices.snapshot());
    return target && sameDevice(target.reference, reference) && (!action || target.input);
  };
  const unsubscribe = devices.subscribe(() => { if (!valid()) revoked.abort(); });
  async function invoke(capability: 'input' | 'screenshot') {
    active.throwIfAborted();
    if (!valid()) throw new Error('鸿蒙设备或能力已变化');
    return invokeHarmony(context, reference, active, capability, action);
  }
  try {
    if (action) {
      if (action.kind === 'focused_text' && (!action.text || new TextEncoder().encode(action.text).length > 1024 || /\p{Cc}/u.test(action.text)))
        throw new Error('输入内容须为 1 至 1024 个 UTF-8 字节，不能包含换行或控制字符');
      const { result } = await invoke('input');
      if (!isRecord(result) || result.device_id !== reference.localId || result.action !== action.kind || result.dispatched !== true)
        throw new Error('设备输入未确认，请刷新画面核对');
      if (streaming) return null;
    }
    const envelope = await invoke('screenshot');
    const [file] = envelope.artifacts;
    if (envelope.artifacts.length !== 1 || file?.mediaType !== 'image/jpeg' || file.filename !== 'screenshot.jpeg')
      throw new Error('鸿蒙截图未返回预期的 JPEG');
    const { data } = await downloadPublishedArtifact(artifacts, envelope, file.filename, active);
    active.throwIfAborted();
    return data;
  } finally { await unsubscribe(); }
}
