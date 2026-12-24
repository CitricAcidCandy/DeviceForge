import type { DeviceRef, HostContext } from '@deviceforge/plugin-sdk';
import { sameDevice, type ScreenVideoFrame } from '@deviceforge/devices/model';
import { isRecord } from '@deviceforge/business-kit/api';
import { harmonyTarget } from './control.ts';
import { videoSink } from './video.ts';
import { createKeyboard } from './keyboard.ts';
import { hasMirrorStatus, mirrorStatus } from './status.ts';
import type { HarmonyDebug } from './debug.ts';

import type { Gesture } from './gesture.ts';

export type TouchSender = (action: Gesture, signal: AbortSignal) => Promise<null>;
export type TouchChannel = { send?: TouchSender; keyboard?: ReturnType<typeof createKeyboard> };

// 与桥接端约定 5 个大端 u16。手势为独立消息，不跨请求持有按下状态。
export function touchBytes(action: Gesture) {
  const fields = action.kind === 'tap' ? [action.x, action.y, action.x, action.y, 0] : [
    action.x1, action.y1, action.x2, action.y2,
    Math.max(16, Math.min(750, Math.round(Math.hypot(action.x2 - action.x1, action.y2 - action.y1) * 1000 / action.velocity_pps))),
  ];
  return fields.flatMap(value => [value >>> 8, value & 255]);
}

const operation = 'plugin.harmony-device.mirror';
const sessions = '/api/v2/sessions';
type Identity = { id: string; generation: string };
function session(value: unknown, expected?: Identity) {
  if (!isRecord(value) || value.plugin_id !== 'harmony-device' || value.operation !== operation ||
    typeof value.id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value.id) ||
    typeof value.generation !== 'string' || !value.generation ||
    (expected && (expected.id !== value.id || expected.generation !== value.generation)) ||
    !['opening', 'running', 'stopping', 'finished'].includes(String(value.status))) throw new Error('投屏会话身份无效');
  return { id: value.id, generation: value.generation, status: value.status, completion: value.completion };
}
function pause(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}

export async function mirror(context: HostContext, reference: DeviceRef, draw: (frame: ScreenVideoFrame) => void, stop: AbortSignal, debug?: HarmonyDebug, channel?: TouchChannel) {
  const report = debug?.(reference);
  const start = performance.now();
  let received = false;
  report?.({ stream: '正在启动', firstFrame: '未收到' });
  try {
    await stream(context, reference, frame => {
      draw(frame);
      if (!received) {
        received = true;
        report?.({ stream: '播放中', firstFrame: Math.round(performance.now() - start) + ' ms' });
      }
    }, stop, debug, channel);
    report?.({ stream: '已停止' });
  } catch (error) {
    if (!stop.aborted && !context.signal.aborted) {
      // refreshProvider 会先撤销目录和选机。开流失败不应清空在线设备，也不应把超时当成未授权。
      const message = error instanceof Error ? error.message : '';
      const reason = message.includes('设备尚未授权') ? '等待 USB 授权' : message.includes('设备已离线') ? '设备已离线' :
        message.includes('首帧') ? '首帧超时' : message.includes('未确认正常退出') ? 'SDK 退出未确认' :
        message.includes('视频流中断') ? '视频流中断' : '';
      const stage = received ? '播放中断' : '启动失败';
      report?.({ stream: reason ? stage + ' · ' + reason : stage });
    } else report?.({ stream: '已停止' });
    throw error;
  }
}

async function stream(context: HostContext, reference: DeviceRef, draw: (frame: ScreenVideoFrame) => void, stop: AbortSignal, debug?: HarmonyDebug, channel?: TouchChannel) {
  const { transport, devices, onCleanup } = context;
  if (!transport || !devices || !onCleanup) throw new Error('当前宿主缺少投屏会话能力');
  const cancel = new AbortController();
  const active = AbortSignal.any([context.signal, stop, cancel.signal]);
  const current = () => sameDevice(harmonyTarget(devices.snapshot())?.reference ?? null, reference);
  active.throwIfAborted();
  if (!current()) throw new Error('投屏设备已变化');
  let touch = false;
  let keyboardSupported = false;
  // 旧服务端没有只读检查，沿用原来的直接打开协议。
  if (hasMirrorStatus(devices.snapshot(), reference)) {
    const status = await mirrorStatus(context, reference, active, debug, keyboard => {
      touch = !!channel && !!harmonyTarget(devices.snapshot())?.input;
      keyboardSupported = touch && keyboard;
    });
    active.throwIfAborted();
    if (!current()) throw new Error('投屏设备已变化');
    if (status.ready !== true) throw new Error(status.reason ?? '鸿蒙投屏依赖尚未就绪');
  }
  let first = true;
  const sink = videoSink(frame => {
    if (!active.aborted && current()) { draw(frame); first = false; }
  }, error => cancel.abort(error));
  const unsubscribe = devices.subscribe(() => { if (!current()) cancel.abort(new Error('投屏设备已变化')); });
  const startup = setTimeout(() => { if (first) cancel.abort(new Error('投屏未收到可解码的首帧')); }, 35000);
  // 切换设备时仍等待已经提交的打开回执，按精确会话身份释放，避免误关其他窗口。
  const opening = Promise.resolve().then(async () => {
    active.throwIfAborted();
    const { data } = await transport.request({ path: sessions, method: 'POST', body: { operation, input: { device_id: reference.localId, ...(touch ? { touch: true } : {}) } } },
      AbortSignal.timeout(12000));
    if (!isRecord(data) || data.status !== 'opening' || data.output_sequence !== 0) throw new Error('投屏打开回执无效');
    return session(data);
  });
  const cleanup = onCleanup(async ({ transport: host, signal }) => {
    cancel.abort();
    const accepted = await opening.catch(() => null);
    if (!accepted) return;
    if (!host) throw new Error('投屏清理通道不可用');
    const path = sessions + '/' + accepted.id;
    // release 会由宿主在进程退出后回收记录，禁止再轮询已经自动移除的会话。
    const info = session((await host.request({ path: path + '/release', method: 'POST' }, signal)).data, accepted);
    if (info.status !== 'stopping' && info.status !== 'finished') throw new Error('投屏停止请求未确认');
    if (info.status === 'finished' && (!isRecord(info.completion) || info.completion.cleanup !== 'complete' || !info.completion.process_exited))
      throw new Error('投屏进程未确认退出');
  });
  let sender: TouchSender | undefined;
  let keyboard: ReturnType<typeof createKeyboard> | undefined;
  try {
    const accepted = await opening;
    if (touch && channel) {
      const send = async (bytes: number[], signal: AbortSignal) => {
        const target = harmonyTarget(devices.snapshot());
        const sending = AbortSignal.any([signal, active, AbortSignal.timeout(1500)]);
        sending.throwIfAborted();
        if (channel.send !== sender || !target?.input || !sameDevice(target.reference, reference)) throw new Error('投屏设备或触控权限已变化');
        // 送达状态未知时绝不重发，避免同一次点击执行两遍。
        const { data } = await transport.request({ path: sessions + '/' + accepted.id + '/input', method: 'POST',
          body: { bytes } }, sending);
        sending.throwIfAborted();
        if (!isRecord(data) || data.id !== accepted.id || data.accepted !== true) throw new Error('投屏未确认接收输入，请核对画面');
      };
      sender = async (gesture, signal) => { await send(touchBytes(gesture), signal); return null; };
      channel.send = sender;
      if (keyboardSupported) channel.keyboard = keyboard = createKeyboard(bytes => send(bytes, active), active);
    }
    let after = 0;
    while (true) {
      active.throwIfAborted();
      const { data } = await transport.request({ path: sessions + '/' + accepted.id + '/output?after=' + after + '&limit=64' }, active);
      active.throwIfAborted();
      if (!isRecord(data) || !Array.isArray(data.chunks) || data.chunks.length > 64) throw new Error('投屏响应异常');
      const info = session(data.session, accepted);
      for (const chunk of data.chunks) {
        if (!isRecord(chunk) || chunk.sequence !== after + 1 || !Array.isArray(chunk.bytes) ||
            !chunk.bytes.length || chunk.bytes.length > 8192 || chunk.bytes.some(x => typeof x !== 'number' || !Number.isInteger(x) || x < 0 || x > 255))
          throw new Error('投屏数据不连续，请重新投屏');
        if (chunk.stream === 'stderr' && keyboard) keyboard.receipt(chunk.bytes.map(Number));
        else if (chunk.stream === 'stdout') sink.push(Uint8Array.from(chunk.bytes));
        else throw new Error('投屏输出通道异常');
        after++;
      }
      if (data.next_sequence !== after) throw new Error('投屏数据游标异常');
      if (info.status === 'finished') {
        const outcome = isRecord(info.completion) && info.completion.outcome;
        throw new Error(isRecord(outcome) && typeof outcome.error === 'string' ? outcome.error : 'HOScrcpy 投屏已结束');
      }
      if (data.chunks.length < 64) await pause(data.chunks.length ? 4 : 16, active);
    }
  } catch (error) {
    if (!stop.aborted && !context.signal.aborted) throw cancel.signal.reason ?? error;
  } finally {
    cancel.abort();
    if (channel && channel.send === sender) delete channel.send;
    if (channel && channel.keyboard === keyboard) delete channel.keyboard;
    clearTimeout(startup);
    sink.close();
    await unsubscribe();
    await cleanup();
  }
}
