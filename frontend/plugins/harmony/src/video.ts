import type { ScreenVideoFrame } from '@deviceforge/devices/model';
import { avcMime, mediaSourcePlayer } from './media-source.ts';

export function decoderMode() {
  if (typeof VideoDecoder === 'function' && typeof EncodedVideoChunk === 'function') return 'WebCodecs';
  if (typeof MediaSource === 'function' && typeof MediaSource.isTypeSupported === 'function' &&
      typeof document !== 'undefined' && typeof URL.createObjectURL === 'function' &&
      ['42E01E', '4D401F', '640028'].some(profile => MediaSource.isTypeSupported(avcMime(profile)))) return 'MediaSource';
  return null;
}

export const unsupportedVideo = () => globalThis.isSecureContext === false
  ? '当前 HTTP 页面无法使用 WebCodecs，浏览器也不支持 H.264 兼容播放。请改用 HTTPS，或在运行宿主的电脑上用 localhost 打开'
  : '当前浏览器不支持 H.264 投屏，请使用支持视频解码的新版 Chrome 或 Edge';

// Java 每次 onData 输出一个长度为大端 u32 的 Annex B 数据包，宿主以 8 KiB 为上限分片。
export function packetReader(consume: (bytes: Uint8Array) => void) {
  const header = new Uint8Array(4);
  let packet: Uint8Array | undefined, offset = 0;
  return (bytes: Uint8Array) => {
    for (let i = 0; i < bytes.length;) {
      const target = packet ?? header;
      const n = Math.min(target.length - offset, bytes.length - i);
      target.set(bytes.subarray(i, i + n), offset);
      offset += n; i += n;
      if (offset !== target.length) continue;
      offset = 0;
      if (packet) { consume(packet); packet = undefined; }
      else {
        const size = new DataView(header.buffer).getUint32(0);
        if (size < 4 || size > 4194304) throw new Error('投屏视频帧长度异常');
        packet = new Uint8Array(size);
      }
    }
  };
}

function units(data: Uint8Array) {
  const starts: number[] = [];
  for (let i = 2; i < data.length; ++i) {
    if (data[i] === 1 && !data[i - 1] && !data[i - 2]) {
      if (starts.length >= 512) throw new Error('H.264 单帧分片过多');
      starts.push(i + 1); i += 2;
    }
  }
  if (!starts.length || data.subarray(0, starts[0]! - 1).some(Boolean))
    throw new Error('HOScrcpy 未返回 H.264 Annex B 视频');
  return starts.map((start, index) => {
    const next = starts[index + 1];
    let end = next ? next - 3 : data.length;
    if (next && data[end - 1] === 0) --end;
    if (start >= end) throw new Error('H.264 数据不完整');
    return data.subarray(start, end);
  });
}

export function videoSink(draw: (frame: ScreenVideoFrame) => void, fail: (error: Error) => void) {
  const mode = decoderMode();
  if (!mode) throw new Error(unsupportedVideo());
  let sps: Uint8Array | undefined, pps: Uint8Array | undefined;
  let needKey = true, timestamp = 0, closed = false;
  let player: ReturnType<typeof mediaSourcePlayer> | undefined;
  const decoder = mode === 'WebCodecs' ? new VideoDecoder({
    output(frame) {
      try { draw(frame); } catch { fail(new Error('投屏画面绘制失败')); }
      finally { frame.close(); }
    },
    error: () => fail(new Error('H.264 解码失败，请检查浏览器视频解码支持')),
  }) : null;
  const push = packetReader(data => {
    if (closed) return;
    let key = false, video = false;
    const slices: Uint8Array[] = [];
    for (const unit of units(data)) {
      const type = unit[0]! & 31;
      if (type === 7 || type === 8) {
        if (unit.length > 65536 || (type === 7 && unit.length < 4)) throw new Error('H.264 参数集无效');
        const old = type === 7 ? sps : pps;
        if (!old || old.length !== unit.length || old.some((byte, i) => byte !== unit[i])) needKey = true;
        if (type === 7) sps = unit.slice(); else pps = unit.slice();
      } else {
        key ||= type === 5;
        video ||= type === 1 || type === 5;
        slices.push(unit);
      }
    }
    if (!video || !sps || !pps) return;
    if (decoder && decoder.decodeQueueSize > 8) { decoder.reset(); needKey = true; }
    if (player?.busy()) { player.close(); player = undefined; needKey = true; }
    if (needKey) {
      if (!key) return;
      const profile = Array.from(sps.subarray(1, 4), b => b.toString(16).padStart(2, '0')).join('');
      if (decoder) decoder.configure({ codec: 'avc1.' + profile, optimizeForLatency: true });
      else {
        player?.close();
        player = mediaSourcePlayer(profile, sps, pps, draw, fail);
      }
      needKey = false;
    }
    if (!decoder) { player?.append(key, slices); return; }
    if (key) slices.unshift(sps, pps);
    const bytes = new Uint8Array(slices.reduce((total, unit) => total + unit.length + 4, 0));
    let at = 0;
    for (const unit of slices) { bytes[at + 3] = 1; bytes.set(unit, at + 4); at += 4 + unit.length; }
    timestamp = Math.max(timestamp + 1, Math.round(performance.now() * 1000));
    decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp, data: bytes }));
  });
  return { push, close() {
    closed = true;
    player?.close();
    if (decoder && decoder.state !== 'closed') decoder.close();
  } };
}
