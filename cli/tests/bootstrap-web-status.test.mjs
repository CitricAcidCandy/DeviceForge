import test from 'node:test';
import assert from 'node:assert/strict';
import { startWebServer } from '../src/web-server.mjs';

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
