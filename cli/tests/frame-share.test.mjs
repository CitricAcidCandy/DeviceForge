import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { frameShares } from '../src/frame-share.mjs';

const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);
const VALID_JPEG_2 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02, 0xff, 0xd9]);

async function startServer(t) {
  const shares = frameShares();
  const server = http.createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    if (!shares.handle(req, res, path)) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  t.after(async () => {
    shares.close();
    await new Promise(resolve => server.close(resolve));
  });
  return { baseUrl, shares, origin: baseUrl };
}

function readMultipartFrames(baseUrl, path) {
  return new Promise((resolve, reject) => {
    const req = http.get(baseUrl + path, res => {
      if (res.statusCode !== 200) {
        res.resume();
        resolve({ status: res.statusCode, chunks: [], done: Promise.resolve(Buffer.alloc(0)) });
        return;
      }
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      const done = new Promise(doneResolve => {
        res.on('end', () => doneResolve(Buffer.concat(chunks)));
        res.on('close', () => doneResolve(Buffer.concat(chunks)));
      });
      resolve({ status: res.statusCode, headers: res.headers, chunks, done, destroy: () => res.destroy() });
    });
    req.on('error', reject);
  });
}

async function openShare(baseUrl, origin) {
  const res = await fetch(baseUrl + '/__deviceforge/live', {
    method: 'POST',
    headers: { Origin: origin, 'X-Frame-Action': 'open' },
  });
  assert.equal(res.status, 201);
  return res.json();
}

async function postFrame(baseUrl, origin, id, writer, body, contentType = 'image/jpeg') {
  return fetch(baseUrl + '/__deviceforge/live/' + id, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': contentType,
      'X-Frame-Action': 'frame',
      'X-Frame-Writer': writer,
    },
    body,
  });
}

test('支持开启直播、发布帧、多观看端同时收帧及停止关闭连接', async t => {
  const { baseUrl, origin } = await startServer(t);
  const { id, writer } = await openShare(baseUrl, origin);

  assert.equal((await fetch(baseUrl + '/__deviceforge/live/' + id, { method: 'HEAD' })).status, 204);
  const first = await postFrame(baseUrl, origin, id, writer, VALID_JPEG);
  assert.equal(first.status, 204);

  const viewerA = await readMultipartFrames(baseUrl, '/__deviceforge/live/' + id);
  const viewerB = await readMultipartFrames(baseUrl, '/__deviceforge/live/' + id);
  assert.equal(viewerA.status, 200);
  assert.equal(viewerB.status, 200);
  assert.match(String(viewerA.headers['content-type']), /multipart\/x-mixed-replace/);

  const second = await postFrame(baseUrl, origin, id, writer, VALID_JPEG_2);
  assert.equal(second.status, 204);

  await new Promise(resolve => setTimeout(resolve, 40));
  const stop = await fetch(baseUrl + '/__deviceforge/live/' + id, {
    method: 'POST',
    headers: { Origin: origin, 'X-Frame-Action': 'stop', 'X-Frame-Writer': writer },
  });
  assert.equal(stop.status, 204);

  const [bufA, bufB] = await Promise.all([viewerA.done, viewerB.done]);
  for (const buf of [bufA, bufB]) {
    assert.ok(buf.includes(VALID_JPEG), '观看端应收到首帧');
    assert.ok(buf.includes(VALID_JPEG_2), '观看端应收到后续帧（含分辨率变化）');
    assert.ok(buf.includes(Buffer.from('--df-frame--\r\n')), '停止分享应发送结束边界');
  }
  assert.equal((await fetch(baseUrl + '/__deviceforge/live/' + id, { method: 'HEAD' })).status, 404);
});

test('拒绝错误 Origin、错误 writer 和非法 JPEG 帧', async t => {
  const { baseUrl, origin } = await startServer(t);
  const badOrigin = await fetch(baseUrl + '/__deviceforge/live', {
    method: 'POST',
    headers: { Origin: 'http://evil.example', 'X-Frame-Action': 'open' },
  });
  assert.equal(badOrigin.status, 403);

  const { id, writer } = await openShare(baseUrl, origin);
  assert.equal((await postFrame(baseUrl, origin, id, '0'.repeat(48), VALID_JPEG)).status, 403);
  assert.equal((await postFrame(baseUrl, origin, id, writer, Buffer.from('not-jpeg'))).status, 400);
  assert.equal((await postFrame(baseUrl, origin, id, writer, VALID_JPEG, 'image/png')).status, 400);
  assert.equal((await fetch(baseUrl + '/__deviceforge/live/' + id, { method: 'DELETE' })).status, 405);
});

test('限制单宿主并发直播数量与单流观看端数量', async t => {
  const { baseUrl, origin } = await startServer(t);
  const opened = [];
  for (let i = 0; i < 8; i++) opened.push(await openShare(baseUrl, origin));
  const extra = await fetch(baseUrl + '/__deviceforge/live', {
    method: 'POST',
    headers: { Origin: origin, 'X-Frame-Action': 'open' },
  });
  assert.equal(extra.status, 429);

  const target = opened[0];
  assert.equal((await postFrame(baseUrl, origin, target.id, target.writer, VALID_JPEG)).status, 204);
  const viewers = [];
  for (let i = 0; i < 12; i++) {
    const v = await readMultipartFrames(baseUrl, '/__deviceforge/live/' + target.id);
    assert.equal(v.status, 200);
    viewers.push(v);
  }
  const extraViewer = await readMultipartFrames(baseUrl, '/__deviceforge/live/' + target.id);
  assert.equal(extraViewer.status, 429);
  for (const v of viewers) v.destroy();
});

test('超过 15 秒无新帧后分享自动过期', async t => {
  const originalSetTimeout = globalThis.setTimeout;
  const timers = [];
  globalThis.setTimeout = (fn, delay, ...args) => {
    if (delay === 15_000) {
      const handle = { fn, unref() {} };
      timers.push(handle);
      return handle;
    }
    return originalSetTimeout(fn, delay, ...args);
  };
  t.after(() => { globalThis.setTimeout = originalSetTimeout; });

  const { baseUrl, origin } = await startServer(t);
  const { id } = await openShare(baseUrl, origin);
  assert.equal((await fetch(baseUrl + '/__deviceforge/live/' + id, { method: 'HEAD' })).status, 204);
  assert.ok(timers.length >= 1);
  timers[timers.length - 1].fn();
  assert.equal((await fetch(baseUrl + '/__deviceforge/live/' + id, { method: 'HEAD' })).status, 404);
});
