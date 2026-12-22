import type { ScreenVideoFrame } from '@deviceforge/devices/model';
import { fragment, initialization } from './avc-mp4.ts';

export const avcMime = (profile: string) => 'video/mp4; codecs="avc1.' + profile + '"';

// 使用浏览器自己的 H.264 解码器。video 仅作画布的同步图像源，不插入页面。
export function mediaSourcePlayer(profile: string, sps: Uint8Array, pps: Uint8Array,
  draw: (frame: ScreenVideoFrame) => void, fail: (error: Error) => void) {
  const mime = avcMime(profile);
  if (!MediaSource.isTypeSupported(mime)) throw new Error('浏览器无法播放此 H.264 编码，请改用最新版 Chrome 或 Edge 的 HTTPS 页面');
  const init = initialization(sps, pps);
  const media = new MediaSource();
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  const url = URL.createObjectURL(media);
  let buffer: SourceBuffer | undefined, closed = false, index = 0, callback: number | undefined;
  let removed = 0, queued = init.byteLength;
  const queue = [init];
  function close() {
    if (closed) return;
    closed = true;
    queue.length = 0;
    if (callback !== undefined) video.cancelVideoFrameCallback(callback);
    media.removeEventListener('sourceopen', open);
    buffer?.removeEventListener('updateend', drain);
    buffer?.removeEventListener('error', failed);
    video.removeEventListener('error', failed);
    video.removeEventListener('loadeddata', paint);
    video.removeEventListener('seeked', paint);
    video.removeEventListener('timeupdate', paint);
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
  function failed() {
    if (closed) return;
    close();
    fail(new Error('浏览器 H.264 兼容播放失败，请重新投屏或改用 HTTPS 页面'));
  }
  function paint() {
    if (closed || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
    try {
      draw(Object.assign(video, { displayWidth: video.videoWidth, displayHeight: video.videoHeight }));
    } catch { failed(); }
  }
  function nextFrame() {
    paint();
    if (!closed) callback = video.requestVideoFrameCallback(nextFrame);
  }
  function drain() {
    if (!buffer || closed || buffer.updating || media.readyState !== 'open') return;
    try {
      const ranges = buffer.buffered;
      if (ranges.length) {
        const end = ranges.end(ranges.length - 1);
        // 追上实时画面，兼顾静止屏幕很久才发一帧的场景。
        if (!video.seeking && end - video.currentTime > (video.readyState <= 2 ? 0.04 : 0.25)) {
          video.currentTime = end - 0.02;
        }
        if (video.currentTime - removed > 6) {
          removed = video.currentTime - 3;
          buffer.remove(0, removed);
          return;
        }
      }
      const part = queue.shift();
      if (part) { queued -= part.byteLength; buffer.appendBuffer(part); }
    } catch { failed(); }
  }
  function open() {
    if (closed || buffer) return;
    try {
      buffer = media.addSourceBuffer(mime);
      buffer.addEventListener('error', failed);
      buffer.addEventListener('updateend', drain);
      media.duration = Infinity;
      drain();
      void video.play().catch(failed);
    } catch { failed(); }
  }
  media.addEventListener('sourceopen', open);
  video.addEventListener('error', failed);
  video.addEventListener('loadeddata', paint);
  video.addEventListener('seeked', paint);
  if (typeof video.requestVideoFrameCallback === 'function') callback = video.requestVideoFrameCallback(nextFrame);
  else video.addEventListener('timeupdate', paint);
  video.src = url;
  return {
    busy: () => queue.length > 12 || queued > 8 * 1024 * 1024,
    append(key: boolean, slices: readonly Uint8Array[]) {
      if (closed) return;
      const part = fragment(index++, key, slices);
      queue.push(part);
      queued += part.byteLength;
      drain();
    },
    close,
  };
}
