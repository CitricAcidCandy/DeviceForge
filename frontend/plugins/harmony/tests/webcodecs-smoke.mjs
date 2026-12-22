// 从仓库根执行。依赖 JDK、ffmpeg、Chrome 和已按 README 放置的 SDK，所有运行文件位于 artifacts。
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve, delimiter } from 'node:path';
import { createHash } from 'node:crypto';
import { strict as assert } from 'node:assert';
import ts from 'typescript';

const dir = mkdtempSync(resolve('artifacts/harmony-video-'));
const jar = ['dependency-stock', 'hoscrcpy-sdk'].map(folder => resolve('artifacts', folder, 'hosScrcpy-1.0.18-beta.jar')).find(existsSync);
assert.ok(jar, '缺少本机 HOScrcpy SDK 测试文件');
assert.equal(createHash('sha256').update(readFileSync(jar)).digest('hex'), '2ce60b1893cc2be471a8cd7eab7e4127e41921f1f89a32a134c730ba15c8c0fd');
const settings = { windowsHide: true, timeout: 20000, env: { ...process.env, TEMP: dir, TMP: dir } };
execFileSync('javac', ['-proc:none', '--release', '11', '-encoding', 'UTF-8', '-cp', jar, '-d', dir,
  'backend/plugins/harmony-device/src/live/HosBridge.java', 'backend/plugins/harmony-device/tests/fixtures/HosCallback.java'], settings);
const video = execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=red:size=320x180',
  '-frames:v', '1', '-c:v', 'libx264', '-colorspace', 'smpte170m', '-color_primaries', 'smpte170m',
  '-color_trc', 'smpte170m', '-tune', 'zerolatency', '-f', 'h264', 'pipe:1'], settings);
const packet = execFileSync('java', ['-cp', dir + delimiter + jar, 'HosCallback'], { ...settings, input: video });
assert.equal(packet.readUInt32BE(), video.length);
assert.deepEqual(packet.subarray(4), video);
console.log('SDK callback OK, H.264 bytes', video.length);
const modules = new Map(['video', 'media-source', 'avc-mp4'].map(name => ['/' + name + '.ts',
  ts.transpileModule(readFileSync(new URL('../src/' + name + '.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText]));
// 后续帧由 P 帧切换为蓝色，首帧单独发出以覆盖手机静止时的冷启动。
const movie = execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i',
  'color=red:size=320x180:rate=30:duration=0.3', '-f', 'lavfi', '-i', 'color=blue:size=320x180:rate=30:duration=0.7',
  '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0', '-c:v', 'libx264', '-tune', 'zerolatency',
  '-x264-params', 'aud=1:scenecut=0:keyint=60', '-f', 'h264', 'pipe:1'], settings);
const frames = [];
for (let i = 0; i < movie.length;) {
  const end = movie.indexOf(Buffer.from([0, 0, 0, 1, 9]), i + 1);
  const frame = movie.subarray(i, end < 0 ? movie.length : end);
  const size = Buffer.alloc(4); size.writeUInt32BE(frame.length);
  frames.push(Buffer.concat([size, frame]).toString('base64'));
  i += frame.length;
}
assert.equal(frames.length, 30);
const portrait = execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=lime:size=180x320',
  '-colorspace', 'smpte170m', '-color_primaries', 'smpte170m', '-color_trc', 'smpte170m',
  '-frames:v', '1', '-c:v', 'libx264', '-profile:v', 'baseline', '-tune', 'zerolatency', '-f', 'h264', 'pipe:1'], settings);
const length = Buffer.alloc(4); length.writeUInt32BE(portrait.length);
const rotated = Buffer.concat([length, portrait]).toString('base64');
let result;
const server = createServer((req, res) => {
  if (process.env.VIDEO_TRACE) console.log('test page', req.url.split('?')[0]);
  if (modules.has(req.url)) { res.setHeader('Content-Type', 'text/javascript'); res.end(modules.get(req.url)); return; }
  if (req.url.startsWith('/result?')) { result.resolve(decodeURIComponent(req.url.slice(8))); res.end('ok'); return; }
  if (req.url !== '/') { res.writeHead(404).end(); return; }
  res.setHeader('Content-Type', 'text/html');
  res.end(`<canvas width="320" height="180"></canvas><script>
    function reportError(msg) { fetch('/result?' + encodeURIComponent(JSON.stringify({msg: String(msg)}))); }
    window.addEventListener('error',event => reportError(event.message));
    window.addEventListener('unhandledrejection',event => reportError(event.reason));
  </script><script type="module">
    import {videoSink,decoderMode} from '/video.ts';
    let finished = false, sink, activeUrls = 0;
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = item => { activeUrls++; return create(item); };
    URL.revokeObjectURL = url => { activeUrls--; revoke(url); };
    const mode = decoderMode();
    const done = msg => {
      if (finished) return;
      finished = true;
      sink?.close();
      fetch('/result?' + encodeURIComponent(JSON.stringify({mode, secure:isSecureContext, msg, activeUrls})));
    };
    function feed(base64) {
      const packet = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
      for (let i = 0; i < packet.length; i += 17) sink.push(packet.slice(i, i + 17));
    }
    try {
      let first = false, blue = false, green = false, last;
      sink = videoSink(frame => {
        const ctx = document.querySelector('canvas').getContext('2d');
        ctx.drawImage(frame,0,0);
        const [r,g,b] = ctx.getImageData(10,10,1,1).data;
        last = [frame.displayWidth,frame.displayHeight,r,g,b].join(',');
        if (frame.displayWidth === 180 && frame.displayHeight === 320) {
          // 不同浏览器的 YUV 转换有色差，此处同时核验旋转后的宽高和主色。
          if (g >= 200 && r <= 35 && b <= 35) green = true;
          return;
        }
        if (frame.displayWidth !== 320 || frame.displayHeight !== 180) return done('unexpected dimensions');
        if (r >= 223 && g <= 32 && b <= 32) first = true;
        if (b >= 223 && r <= 32 && g <= 32) blue = true;
      }, err => done(err.message));
      const delay = ms => new Promise(resolve => setTimeout(resolve,ms));
      feed('${packet.toString('base64')}');
      for(let i=0; !first && !finished && i<80; ++i) await delay(25);
      if (!first) done('no red first frame');
      const frames = ${JSON.stringify(frames)};
      for (let round=0; round<(mode === 'MediaSource' ? 7 : 1) && !finished; round++) {
        blue = false;
        for (const data of frames) {
          if (finished) break;
          feed(data);
          await delay(34);
        }
        for(let i=0; !blue && !finished && i<40; ++i) await delay(25);
        if (!blue) done('no blue frame at second ' + round);
      }
      feed('${rotated}');
      for(let i=0; !green && !finished && i<80; ++i) await delay(25);
      done(green ? 'OK' : 'no green portrait frame ' + last);
    } catch (err) { done(err.message); }
  </script>`);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
try {
  // 只监听回环地址。第二次使用普通 HTTP 站点名，验证真实非安全上下文，不关闭安全策略。
  for (const [host, mode, secure] of [['127.0.0.1','WebCodecs',true],['mirror.test','MediaSource',false]]) {
    result = Promise.withResolvers();
    const profile = mkdtempSync(resolve(dir, 'video-test-'));
    const chrome = spawn(process.env.CHROME_BIN || 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
      '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
      '--disable-gpu', '--in-process-gpu', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
      '--no-proxy-server', '--host-resolver-rules=MAP mirror.test 127.0.0.1',
      '--user-data-dir=' + profile, 'http://' + host + ':' + server.address().port + '/',
    ], { windowsHide: true, env: settings.env, stdio: process.env.VIDEO_TRACE ? ['ignore', 'ignore', 'inherit'] : 'ignore' });
    // Windows 上 Edge 的启动进程可在浏览器接管后正常退出，以当前页面的回报为准。
    const { reject } = result;
    chrome.once('error', reject);
    chrome.once('exit', (code, signal) => {
      if (code !== 0) reject(new Error(mode + ' browser exited: ' + (signal ?? code)));
    });
    const timer = setTimeout(() => reject(new Error(mode + ' timed out')), 65000);
    try {
      const actual = JSON.parse(await result.promise);
      console.log(host, actual);
      assert.deepEqual(actual, { mode, secure, msg: 'OK', activeUrls: 0 });
    } finally {
      clearTimeout(timer);
      if (chrome.exitCode === null && chrome.signalCode === null) {
        const fallback = setTimeout(() => chrome.kill(), 5000);
        chrome.once('exit', () => clearTimeout(fallback));
      }
      try {
        const [port, path] = readFileSync(resolve(profile, 'DevToolsActivePort'), 'utf8').trim().split(/\r?\n/);
        const ws = new WebSocket('ws://127.0.0.1:' + port + path);
        ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
      } catch { chrome.kill(); }
    }
  }
} finally { server.closeAllConnections(); server.close(); }
