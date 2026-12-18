import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, get } from 'node:http';
import { once } from 'node:events';
import { startWebServer } from '../src/web-server.mjs';

const path = '/api/v2/realtime/socket.io/?EIO=4&transport=websocket';
async function setup(t, mcpOnly = false) {
  const backend = createServer();
  backend.listen(0, '127.0.0.1');
  await once(backend, 'listening');
  t.after(() => backend.close());
  const allowedHosts = [];
  const web = await startWebServer({ port: 0, backendPort: backend.address().port, allowedHosts, mcpOnly });
  t.after(() => web.close());
  const port = web.server.address().port;
  const host = '127.0.0.1:' + port;
  allowedHosts.push(host);
  function connect(url = path, extra = {}) {
    return new Promise((resolve, reject) => {
      const req = get({ hostname: '127.0.0.1', port, path: url, headers: {
        connection: 'Upgrade', upgrade: 'websocket', origin: 'http://' + host, ...extra,
      } }, res => { res.resume(); resolve({ status: res.statusCode }); });
      req.on('error', reject);
      req.on('upgrade', (res, socket, head) => resolve({ status: res.statusCode, socket, head }));
      req.setTimeout(3000, () => req.destroy(new Error('握手超时')));
    });
  }
  return { backend, host, connect };
}

test('实时代理保留来源、查询参数、首帧与双向流量', { timeout: 5000 }, async t => {
  const { backend, host, connect } = await setup(t);
  backend.on('upgrade', (req, socket) => {
    assert.equal(req.url, path);
    assert.equal(req.headers.origin, 'http://' + host);
    socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\nhello');
    socket.pipe(socket);
  });
  const { status, socket, head } = await connect();
  assert.equal(status, 101);
  try {
    socket.write('world');
    let data = head.toString();
    while (data.length < 10) data += (await once(socket, 'data'))[0];
    assert.equal(data, 'helloworld');
  } finally { socket.destroy(); }
});

test('拒绝跨站、错误 Host、错误路径与 MCP 端口升级，保留后端拒绝状态', async t => {
  const { backend, connect } = await setup(t);
  backend.on('upgrade', (_, socket) => socket.end('HTTP/1.1 429 Busy\r\nContent-Length: 0\r\n\r\n'));
  assert.equal((await connect(path, { origin: 'http://localhost' })).status, 403);
  assert.equal((await connect(path, { host: 'other', origin: 'http://other' })).status, 403);
  assert.equal((await connect('/api/other')).status, 404);
  assert.equal((await connect()).status, 429);
  const mcp = await setup(t, true);
  assert.equal((await mcp.connect()).status, 404);
});
