import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '../device-provider/client.mjs';
import { authenticatedClient } from '../harmony-npx-smoke/client.mjs';
import { fullMcpUrl, requestUrl } from '../mcp-endpoint.mjs';
import { clientFor as nested } from '../nested-device-artifacts/client.mjs';
import { clientFor as deadline } from '../ordinary-deadline-http/client.mjs';

const base = 'http://127.0.0.1:7031';
const endpoint = 'http://127.0.0.1:7032/mcp';

test('仅 /mcp 默认补 full，保留显式模式、原查询和非 MCP 路由', () => {
  const custom = endpoint + '?a=x%20y&a=z';
  assert.equal(fullMcpUrl(custom), custom + '&mode=full');
  for (const mode of ['index', 'full']) {
    const explicit = custom + '&mode=' + mode;
    assert.equal(fullMcpUrl(explicit), explicit);
  }
  assert.equal(
    requestUrl(base, '/mcp?mode=index', custom + '&mode=full'),
    custom + '&mode=index',
  );
  assert.equal(requestUrl(base, '/mcp?a=1', endpoint + '?mode=index'), endpoint + '?mode=index&a=1');
  for (const path of ['/api/v2/jobs?mode=all', '/mcp-extra', '/mcp/sub', '/api/v2/mcp']) {
    assert.equal(requestUrl(base, path, endpoint), base + path);
    assert.equal(fullMcpUrl(base + path), base + path);
  }
});

test('共享与独立端口的目录、原名工具和原始请求使用同一 MCP 路由，HTTP 不串端口', async (t) => {
  const urls = [];
  const logId = '12345678-1234-1234-1234-123456789abc';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    urls.push(String(url));
    const result = {
      tools: [], isError: false, structuredContent: {}, _meta: { 'deviceforge/log_id': logId },
    };
    const body = options.body
      ? { id: JSON.parse(options.body).id, result }
      : { data: {}, log_id: logId };
    return Response.json(body, { headers: { 'x-deviceforge-log-id': logId } });
  });
  const mcp = endpoint + '?scope=test';
  const full = mcp + '&mode=full';
  for (const [client, expected] of [
    [createClient(base, {}), base + '/mcp?mode=full'],
    [deadline(base, {}, { mcp }), full],
    [deadline(base, {}, { mcp: endpoint + '?mode=index' }), endpoint + '?mode=index'],
    [nested(base, {}, { mcp }).client, full],
    [authenticatedClient(base, mcp, { requests: [] }, 'test'), full],
  ]) {
    await client.tools();
    await client.tool('deviceforge.get_job', { id: 'test' });
    await client.call('/mcp');
    await client.json('/api/v2/jobs?limit=1');
    assert.deepEqual(urls.splice(0), [expected, expected, expected, base + '/api/v2/jobs?limit=1']);
  }
  const { client } = nested(base, {}, { mcp });
  await client.action({}, 'mcp');
  await client.manage('test', 'load', 'mcp');
  assert.deepEqual(urls, [full, full]);
});
