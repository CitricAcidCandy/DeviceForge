// 从仓库根执行。依赖 JDK、ffmpeg、Chrome 和已按 README 放置的 SDK，所有运行文件位于 artifacts。
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve, delimiter } from 'node:path';
import { createHash } from 'node:crypto';
import { strict as assert } from 'node:assert';
import ts from 'typescript';

const dir = resolve('artifacts/hoscrcpy-sdk');
const jar = resolve(dir, 'hosScrcpy-1.0.18-beta.jar');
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
const code = ts.transpileModule(readFileSync(new URL('../src/video.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
const result = Promise.withResolvers();
const server = createServer((req, res) => {
  if (req.url === '/video.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(code); return; }
  if (req.url.startsWith('/result?')) { result.resolve(decodeURIComponent(req.url.slice(8))); res.end('ok'); return; }
  if (req.url !== '/') { res.writeHead(404).end(); return; }
  res.setHeader('Content-Type', 'text/html');
  res.end(`<canvas width="320" height="180"></canvas><script type="module">
    import {videoSink} from '/video.js';
    const done = msg => fetch('/result?' + encodeURIComponent(msg));
    try {
      const sink = videoSink(frame => {
        const ctx = document.querySelector('canvas').getContext('2d');
        ctx.drawImage(frame,0,0);
        const [r,g,b] = ctx.getImageData(10,10,1,1).data;
        // WebCodecs / Canvas 色彩矩阵可能不同，红色样本按每通道 32 以内的偏差验证。
        done(frame.displayWidth === 320 && frame.displayHeight === 180 && r >= 223 && g <= 32 && b <= 32 ? 'OK' :
          [frame.displayWidth, frame.displayHeight, frame.codedWidth, frame.codedHeight, r, g, b].join(','));
      }, err => done(err.message));
      const packet = Uint8Array.from(atob('${packet.toString('base64')}'), c => c.charCodeAt(0));
      for (let i = 0; i < packet.length; i += 17) sink.push(packet.slice(i, i + 17));
    } catch (err) { done(err.message); }
  </script>`);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const chrome = spawn(process.env.CHROME_BIN || 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
  '--user-data-dir=' + mkdtempSync(resolve(dir, 'video-test-')), 'http://127.0.0.1:' + server.address().port + '/',
], { windowsHide: true, env: settings.env, stdio: 'ignore' });
chrome.on('error', result.reject);
const timer = setTimeout(() => result.reject(new Error('WebCodecs timed out')), 20000);
try { assert.equal(await result.promise, 'OK'); console.log('WebCodecs 320x180 pixel check OK'); }
finally { clearTimeout(timer); chrome.kill(); server.closeAllConnections(); server.close(); }
