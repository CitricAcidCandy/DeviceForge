import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { startWebServer } from '../src/web-server.mjs';

test('两个 MCP 入口均以连接地址覆盖来源头，普通 API 不转发该头', async (t) => {
  const backend = createServer((request, response) => {
    response.end(JSON.stringify({ peer: request.headers['x-deviceforge-peer'], path: request.url }));
  });
  await new Promise((resolve, reject) => {
    backend.once('error', reject);
    backend.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => backend.close());
  for (const mcpOnly of [false, true]) {
    const allowedHosts = [];
    const web = await startWebServer({ port: 0, backendPort: backend.address().port, allowedHosts, mcpOnly });
    t.after(() => web.close());
    const host = '127.0.0.1:' + web.server.address().port;
    allowedHosts.push(host);
    const get = async (path) => (await fetch('http://' + host + path, {
      headers: { 'x-deviceforge-peer': '192.0.2.1' },
    })).json();
    const result = await get('/mcp?mode=index');
    assert.match(result.peer, /^(::ffff:)?127[.]0[.]0[.]1$/);
    assert.equal(result.path, '/mcp?mode=index');
    if (!mcpOnly) assert.deepEqual(await get('/api/v2/health'), { path: '/api/v2/health' });
  }
});

test('启动状态为只读无缓存接口，MCP端口不开放此接口', async () => {
  const status = { format_version: 1, state: 'running', revision: 1, remaining: ['marketplace'] };
  const allowedHosts = [];
  const shareOrigins = ['http://192.168.0.10:7030'];
  const web = await startWebServer({ port: 0, backendPort: 1, allowedHosts, shareOrigins,
    bootstrapStatus: () => status,
  });
  try {
    const port = web.server.address().port;
    allowedHosts.push(`127.0.0.1:${port}`);
    const response = await fetch(`http://127.0.0.1:${port}/__deviceforge/bootstrap`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), status);
    const origins = await fetch('http://127.0.0.1:' + port + '/__deviceforge/share-origins');
    assert.deepEqual(await origins.json(), shareOrigins);
    assert.equal((await fetch(`http://127.0.0.1:${port}/__deviceforge/bootstrap`, {
      method: 'POST',
    })).status, 405);
  } finally { await web.close(); }
  const mcp = await startWebServer({ port: 0, backendPort: 1, allowedHosts,
    bootstrapStatus: () => status, mcpOnly: true,
  });
  try {
    const port = mcp.server.address().port;
    allowedHosts.push(`127.0.0.1:${port}`);
    assert.equal((await fetch(`http://127.0.0.1:${port}/__deviceforge/bootstrap`)).status, 404);
  } finally { await mcp.close(); }
});
