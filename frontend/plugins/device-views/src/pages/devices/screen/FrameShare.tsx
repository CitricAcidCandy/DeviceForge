import { useEffect, useRef, useState, type RefObject } from 'react';
import { Share2 } from 'lucide-react';
import { createMediaShareUrl, isLocalShareHost, shareOrigins } from './media-share.ts';
import { saveFile } from '../save-file.ts';

const path = '/__deviceforge/live';
const valid = (key: unknown): key is string => typeof key === 'string' && /^[0-9a-f]{48}$/.test(key);
export const frameSource = 'deviceforge_device_views.frames';

export function SharedFrames({ id }: { id: string }) {
  const [ended, setEnded] = useState(!valid(id));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ended) return;
    const abort = new AbortController();
    const timer = setInterval(async () => {
      try {
        const response = await fetch(path + '/' + id, { method: 'HEAD', signal: abort.signal });
        if (!response.ok) setEnded(true);
      } catch { if (!abort.signal.aborted) setEnded(true); }
    }, 2000);
    return () => { clearInterval(timer); abort.abort(); };
  }, [ended, id]);
  return <main aria-label="分享直播" className="relative grid h-dvh w-full place-items-center bg-black text-white">
    {!ended && <img className="size-full object-contain" alt="设备直播画面" src={path + '/' + id}
      onLoad={() => setReady(true)} onError={() => setEnded(true)} />}
    {(ended || !ready) && <p className="absolute" role="status">{ended ? '分享已结束或链接已失效' : '正在连接直播…'}</p>}
  </main>;
}

export function FrameShare({ canvas, signal }: { canvas: RefObject<HTMLCanvasElement | null>; signal: AbortSignal }) {
  const [active, setActive] = useState(false);
  const [origins, setOrigins] = useState<string[]>([]);
  const [origin, setOrigin] = useState('');
  const [id, setId] = useState('');
  const [notice, setNotice] = useState('');
  const link = id && origin ? createMediaShareUrl({ source: frameSource, deviceId: id, control: false }, origin) : '';
  useEffect(() => {
    if (!active || signal.aborted) return;
    const stop = new AbortController();
    const lifetime = AbortSignal.any([signal, stop.signal]);
    let timer: ReturnType<typeof setTimeout>;
    let release: (() => void) | undefined;
    const close = () => { clearTimeout(timer); release?.(); release = undefined; };
    lifetime.addEventListener('abort', close, { once: true });
    const reset = () => stop.abort();
    window.addEventListener('pagehide', reset);
    const fail = () => {
      if (lifetime.aborted) return;
      setActive(false); setId(''); setNotice('分享未连接，请检查网络并确认宿主支持直播分享');
    };
    async function start() {
      const current = new URL(window.location.href);
      const available = isLocalShareHost(current.hostname)
        ? await fetch('/__deviceforge/share-origins', { signal: AbortSignal.any([lifetime, AbortSignal.timeout(2000)]) })
          .then(r => r.json()).catch(() => []) : [];
      lifetime.throwIfAborted();
      const choices = shareOrigins(available, current);
      setOrigins(choices); setOrigin(choices[0] ?? current.origin);
      const opened = await fetch(path, { method: 'POST', headers: { 'X-Frame-Action': 'open' }, signal: AbortSignal.timeout(4000) });
      if (!opened.ok) return fail();
      const { id, writer } = await opened.json();
      if (!valid(id) || !valid(writer)) return fail();
      const post = (action: string, body?: Blob) => fetch(path + '/' + id, {
        method: 'POST', headers: { 'X-Frame-Action': action, 'X-Frame-Writer': writer },
        ...(body ? { body, signal: AbortSignal.any([lifetime, AbortSignal.timeout(5000)]) } : { keepalive: true }),
      });
      release = () => { void post('stop').catch(() => {}); };
      if (lifetime.aborted) { close(); return; }
      const output = document.createElement('canvas');
      const context = output.getContext('2d');
      if (!context) return fail();
      // 仅在分享期间抽取画面。前一张尚未送达时不再编码，慢观看端不阻塞本机触控。
      const publish = async () => {
        if (lifetime.aborted) return;
        const src = canvas.current;
        if (!src?.width || !src.height) return fail();
        const scale = Math.min(1, 1280 / Math.max(src.width, src.height));
        const w = Math.round(src.width * scale), h = Math.round(src.height * scale);
        if (output.width !== w || output.height !== h) { output.width = w; output.height = h; }
        context.drawImage(src, 0, 0, w, h);
        const image = await new Promise<Blob | null>(resolve => output.toBlob(resolve, 'image/jpeg', 0.78));
        if (lifetime.aborted) return;
        if (!image || !(await post('frame', image)).ok) return fail();
        if (lifetime.aborted) return;
        setId(id);
        timer = setTimeout(() => void publish().catch(fail), 65);
      };
      await publish();
    }
    void start().catch(fail);
    return () => { window.removeEventListener('pagehide', reset); stop.abort(); };
  }, [active, canvas, signal]);
  return <div className="relative flex items-center gap-2">
    <button type="button" className="inline-flex items-center gap-1 rounded-full bg-card px-3 py-1.5 text-studio-black" onClick={() => {
      setId(''); setNotice(''); setActive(!active);
    }}><Share2 size={14} />{active ? '结束分享' : '分享直播'}</button>
    {(active || notice) && <div role="status" className="absolute left-0 top-full mt-2 grid w-64 gap-2 rounded-xl bg-card p-3 text-studio-black shadow-lg">
      {active && !link && '正在生成观看链接…'}
      {link && <>
        <span>{isLocalShareHost(new URL(origin).hostname) ? '仅本机观看，请开启局域网访问后再分享' : '持链接者可观看，无法控制设备'}</span>
        {origins.length > 1 && <select aria-label="分享地址" value={origin} onChange={e => { setOrigin(e.target.value); setNotice(''); }}>
          {origins.map(item => <option key={item}>{item}</option>)}</select>}
        <input readOnly aria-label="分享链接" className="min-w-0 rounded-md bg-muted p-2" value={link} onFocus={e => e.target.select()} />
        <button type="button" className="rounded-md bg-studio-black p-2 text-studio-white" onClick={async e => {
          const field = e.currentTarget.previousElementSibling as HTMLInputElement;
          field.select();
          try {
            if (navigator.clipboard) await navigator.clipboard.writeText(link);
            else if (!document.execCommand('copy')) throw Error();
            setNotice('已复制观看链接');
          } catch { setNotice('请手动复制选中的链接'); }
        }}>复制链接</button>
      </>}
      {notice}
    </div>}
  </div>;
}

export function useFrameRecording(canvas: RefObject<HTMLCanvasElement | null>, playing: boolean, report: (error: string) => void) {
  const recorder = useRef<MediaRecorder | null>(null);
  const [recording, setRecording] = useState(false);
  const supported = typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function' && MediaRecorder.isTypeSupported('video/webm');
  const stop = () => { if (recorder.current?.state === 'recording') recorder.current.stop(); };
  useEffect(() => { if (playing) return stop; }, [playing]);
  function record() {
    if (recorder.current) { stop(); return; }
    if (!canvas.current || !playing) return;
    const chunks: Blob[] = [];
    let stream: MediaStream | undefined;
    const cleanup = () => { stream?.getTracks().forEach(t => t.stop()); recorder.current = null; setRecording(false); };
    try {
      stream = canvas.current.captureStream(30);
      const media = new MediaRecorder(stream, { mimeType: 'video/webm', videoBitsPerSecond: 3000000 });
      let total = 0;
      media.ondataavailable = event => {
        chunks.push(event.data); total += event.data.size;
        if (total >= 128 * 1024 * 1024) stop();
      };
      media.onerror = () => report('录屏中断，请检查浏览器的视频编码支持');
      media.onstop = () => {
        cleanup();
        if (total) saveFile(new Blob(chunks, { type: 'video/webm' }), 'screen-' + Date.now() + '.webm');
      };
      media.start(1000); recorder.current = media; setRecording(true);
    } catch { cleanup(); report('浏览器无法启动录屏'); }
  }
  return supported ? { record, recording, recordBlocked: playing ? null : '请先开始投屏' } : {};
}
