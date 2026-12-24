import { createServer, request as upstreamRequest } from 'node:http';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { inside } from './paths.mjs';
import { frameShares } from './frame-share.mjs';

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};
const hopHeaders = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
];
function headers(source) {
  const result = { ...source };
  for (const name of [
    ...hopHeaders,
    ...(source.connection || '').split(',').map((value) => value.trim().toLowerCase()),
  ])
    delete result[name];
  return result;
}
function failure(response, status, message) {
  if (!response.headersSent)
    response.writeHead(status, {
      'content-type': 'text/plain; charset=utf-8',
      'x-content-type-options': 'nosniff',
    });
  response.end(message);
}

// 仅反向代理固定回环后端，不接收调用方指定的地址，也不替调用方注入令牌。
function proxy(request, response, backendPort, isMcp) {
  const forwarded = headers(request.headers);
  // 始终覆盖客户端同名头，后端按原始连接判断本机调试和快照归属。
  if (isMcp) forwarded['x-deviceforge-peer'] = request.socket.remoteAddress ?? '';
  else delete forwarded['x-deviceforge-peer'];
  forwarded.host = `127.0.0.1:${backendPort}`;
  const upstream = upstreamRequest(
    {
      host: '127.0.0.1',
      port: backendPort,
      path: request.url,
      method: request.method,
      headers: forwarded,
    },
    (incoming) => {
      response.writeHead(incoming.statusCode || 502, headers(incoming.headers));
      incoming.pipe(response);
      incoming.on('error', () => response.destroy());
    },
  );
  upstream.setTimeout(130000, () => upstream.destroy());
  upstream.on('error', () => {
    if (response.destroyed || response.writableEnded) return;
    if (response.headersSent) return response.destroy();
    if (!isMcp) return failure(response, 502, '后端连接失败');
    // 代理没有收到宿主响应，不能沿用客户端传来的日志 ID 或猜测 JSON-RPC id。
    const logId = randomUUID();
    response.writeHead(502, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-deviceforge-log-id': logId,
    });
    response.end(JSON.stringify({
      log_id: logId,
      error: { code: 'mcp_backend_unavailable', message: 'MCP 后端连接失败，请检查宿主状态和日志' },
    }));
  });
  request.on('aborted', () => upstream.destroy());
  response.on('close', () => {
    if (!response.writableFinished) upstream.destroy();
  });
  request.pipe(upstream);
}

// /tasks 与 /debugger 共用连接。保留真实同源 Origin，让后端按命名空间限制调试。
function proxyRealtime(request, client, head, backendPort, allowedHosts, mcpOnly) {
  const { host, origin, upgrade } = request.headers;
  const reject = (status) => client.end('HTTP/1.1 ' + status + ' Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  client.on('error', () => client.destroy());
  const path = request.url.split('?', 1)[0];
  if (mcpOnly || !['/api/v2/realtime/socket.io', '/api/v2/realtime/socket.io/'].includes(path))
    return reject(404);
  if (request.method !== 'GET' || upgrade?.toLowerCase() !== 'websocket' ||
      request.headers['content-length'] || request.headers['transfer-encoding']) return reject(400);
  if (!allowedHosts.includes(host) || origin !== 'http://' + host) return reject(403);
  // 回环后端看到的是代理地址，不能让远端请求通过 Host 冒充本机。
  const peer = client.remoteAddress?.replace(/^::ffff:/, '');
  if (/^(localhost|127\.|\[::1\])/i.test(host) && peer !== '::1' && !peer?.startsWith('127.'))
    return reject(403);
  const upstream = upstreamRequest({
    host: '127.0.0.1', port: backendPort, path: request.url, agent: false,
    headers: { ...headers(request.headers), host: '127.0.0.1:' + backendPort,
      origin, connection: 'Upgrade', upgrade: 'websocket' },
  });
  client.once('close', () => upstream.destroy());
  upstream.setTimeout(10000, () => upstream.destroy());
  upstream.once('error', () => { if (!client.destroyed && !client.writableEnded) reject(502); });
  upstream.once('response', (response) => {
    response.resume();
    reject(response.statusCode >= 400 ? response.statusCode : 502);
  });
  upstream.once('upgrade', (response, socket, initial) => {
    if (client.destroyed) return socket.destroy();
    socket.setTimeout(0);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => client.destroy());
    client.once('close', () => socket.destroy());
    const lines = ['HTTP/1.1 101 Switching Protocols'];
    for (let i = 0; i < response.rawHeaders.length; i += 2)
      lines.push(response.rawHeaders[i] + ': ' + response.rawHeaders[i + 1]);
    client.write(lines.join('\r\n') + '\r\n\r\n');
    if (initial.length) client.write(initial);
    if (head.length) socket.write(head);
    socket.pipe(client).pipe(socket);
  });
  upstream.end();
}

async function staticFile(request, response, root, pathname) {
  if (!['GET', 'HEAD'].includes(request.method)) {
    failure(response, 405, '静态资源只支持 GET/HEAD');
    return;
  }
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    failure(response, 400, '资源路径编码无效');
    return;
  }
  if (decoded.includes('\\') || decoded.includes('\0')) {
    failure(response, 400, '资源路径无效');
    return;
  }
  let path = resolve(root, `.${decoded}`);
  if (!inside(root, path)) {
    failure(response, 400, '资源路径越界');
    return;
  }
  if (decoded === '/') path = join(root, 'index.html');
  let metadata;
  try {
    metadata = await lstat(path);
  } catch {
    if (!extname(path)) {
      path = join(root, 'index.html');
      metadata = await lstat(path);
    } else {
      failure(response, 404, '资源不存在');
      return;
    }
  }
  if (!metadata.isFile() || metadata.isSymbolicLink() || !inside(root, await realpath(path))) {
    failure(response, 404, '资源不存在');
    return;
  }
  response.writeHead(200, {
    'content-type': mime[extname(path)] || 'application/octet-stream',
    'content-length': metadata.size,
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-cache',
  });
  if (request.method === 'HEAD') response.end();
  else await pipeline(createReadStream(path), response);
}

export async function startWebServer({
  port,
  backendPort,
  web,
  ip = '127.0.0.1',
  allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`],
  mcpOnly = false,
  shareOrigins = [],
  bootstrapStatus,
}) {
  const live = frameShares();
  const server = createServer((request, response) => {
    // 允许实际网卡地址；仍拒绝与监听端点无关的 Host。
    if (!allowedHosts.includes(request.headers.host)) {
      failure(response, 403, '请求主机不允许');
      return;
    }
    let url;
    if (!request.url.startsWith('/') || request.url.startsWith('//')) {
      failure(response, 400, '请求地址必须为本站路径');
      return;
    }
    try {
      url = new URL(request.url, `http://${request.headers.host}`);
    } catch {
      failure(response, 400, '请求地址无效');
      return;
    }
    if (mcpOnly) {
      if (url.pathname === '/mcp') proxy(request, response, backendPort, true);
      else failure(response, 404, '此端口仅提供 /mcp');
      return;
    }
    if (live.handle(request, response, url.pathname)) return;
    if (url.pathname === '/__deviceforge/share-origins') {
      if (request.method !== 'GET' || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress)) {
        failure(response, 403, '仅本机可查询分享地址');
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      response.end(JSON.stringify(shareOrigins));
      return;
    }
    if (url.pathname === '/__deviceforge/bootstrap') {
      if (!bootstrapStatus) { failure(response, 404, '当前宿主不提供随附初始化状态'); return; }
      if (!['GET', 'HEAD'].includes(request.method)) { failure(response, 405, '初始化状态只支持 GET/HEAD'); return; }
      const bytes = Buffer.from(JSON.stringify(bootstrapStatus()));
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8',
        'content-length': bytes.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      response.end(request.method === 'HEAD' ? undefined : bytes);
      return;
    }
    if (url.pathname === '/mcp' || url.pathname.startsWith('/api/'))
      proxy(request, response, backendPort, url.pathname === '/mcp');
    else
      staticFile(request, response, web, url.pathname).catch(() =>
        failure(response, 500, '静态资源读取失败'),
      );
  });
  server.on('upgrade', (request, client, head) =>
    proxyRealtime(request, client, head, backendPort, allowedHosts, mcpOnly));
  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, ip, resolve);
  });
  return {
    server,
    close: async () => {
      live.close();
      const closed = new Promise((resolve) => server.close(resolve));
      for (const socket of sockets) socket.destroy();
      await closed;
    },
  };
}
