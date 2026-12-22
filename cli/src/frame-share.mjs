import { randomBytes } from 'node:crypto';

// 单个宿主的内存中继。观看地址与发布凭据分开，不传递设备、控制或会话信息。
const base = '/__deviceforge/live';
const limit = 768 * 1024;
const lifetime = 15_000;
const key = () => randomBytes(24).toString('hex');

export function frameShares() {
  const streams = new Map();
  function stop(id) {
    const stream = streams.get(id);
    if (!stream) return;
    clearTimeout(stream.expiry);
    streams.delete(id);
    for (const viewer of stream.viewers) viewer.end('--df-frame--\r\n');
  }
  function renew(id, stream) {
    clearTimeout(stream.expiry);
    stream.expiry = setTimeout(() => stop(id), lifetime);
    stream.expiry.unref();
  }
  function send(viewer, image) {
    if (viewer.destroyed || viewer.writableNeedDrain) return;
    viewer.cork();
    viewer.write('--df-frame\r\nContent-Type: image/jpeg\r\nContent-Length: ' + image.length + '\r\n\r\n');
    viewer.write(image);
    viewer.write('\r\n');
    viewer.uncork();
  }
  function handle(req, res, path) {
    if (path !== base && !path.startsWith(base + '/')) return false;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const end = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(data && JSON.stringify(data)); return true; };
    const id = path.slice(base.length + 1);
    const stream = streams.get(id);
    if (req.method === 'HEAD') return end(stream ? 204 : 404);
    if (req.method === 'GET') {
      if (!stream) return end(404);
      if (stream.viewers.size >= 12) return end(429);
      res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=df-frame' });
      res.flushHeaders();
      stream.viewers.add(res);
      res.once('close', () => stream.viewers.delete(res));
      if (stream.image) send(res, stream.image);
      return true;
    }
    if (req.method !== 'POST') return end(405);
    if (!['http://', 'https://'].some(prefix => req.headers.origin === prefix + req.headers.host)) return end(403);
    const action = req.headers['x-frame-action'];
    if (path === base && action === 'open') {
      if (streams.size >= 8) return end(429);
      const id = key();
      const stream = { writer: key(), viewers: new Set() };
      streams.set(id, stream);
      renew(id, stream);
      return end(201, { id, writer: stream.writer });
    }
    if (!stream || req.headers['x-frame-writer'] !== stream.writer) return end(403);
    if (action === 'stop') { stop(id); return end(204); }
    const size = Number(req.headers['content-length']);
    if (action !== 'frame' || req.headers['content-type'] !== 'image/jpeg' || !Number.isInteger(size) || size < 4 || size > limit) return end(400);
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('error', () => res.destroy());
    req.on('end', () => {
      if (streams.get(id) !== stream) return end(410);
      const image = Buffer.concat(chunks);
      if (image.length !== size || image.readUInt16BE(0) !== 0xffd8 || image.readUInt16BE(size - 2) !== 0xffd9) return end(400);
      stream.image = image;
      renew(id, stream);
      for (const viewer of stream.viewers) send(viewer, image);
      end(204);
    });
    return true;
  }
  return { handle, close() { for (const id of streams.keys()) stop(id); } };
}
