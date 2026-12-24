import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { bindingEnvironment, mcpStartupDiagnostic } from '../src/start.mjs';
import { startWebServer } from '../src/web-server.mjs';
import { verifyMcpModes } from './mcp-contract.mjs';

test('未指定接入配置时留给宿主；管理员配置按启动目录解析，不修改原环境', () => {
  assert.deepEqual(bindingEnvironment({}), {});
  for (const value of ['', '管理员/接入配置.json', resolve('不存在.json')]) {
    const environment = Object.freeze({
      DEVICEFORGE_INGRESS_CONFIG: value,
      APK_OPERATION_BINDINGS: '操作.json',
    });
    assert.deepEqual(bindingEnvironment(environment), {
      DEVICEFORGE_INGRESS_CONFIG: value && resolve(value),
      APK_OPERATION_BINDINGS: resolve('操作.json'),
    });
  }
});

async function proxyFixture(t, handle) {
  const backend = createServer(handle);
  await new Promise((resolve, reject) => {
    backend.once('error', reject);
    backend.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => backend.close());
  const urls = [];
  for (const mcpOnly of [false, true]) {
    const allowedHosts = [];
    const proxy = await startWebServer({
      port: 0,
      ip: '127.0.0.1',
      backendPort: backend.address().port,
      allowedHosts,
      mcpOnly,
    });
    t.after(() => proxy.close());
    const host = '127.0.0.1:' + proxy.server.address().port;
    allowedHosts.push(host);
    urls.push('http://' + host);
  }
  return urls;
}

test('两个端口的 MCP 代理 502 返回安全诊断，其他 API 及宿主拒绝响应保持原样', async (t) => {
  const urls = await proxyFixture(t, (request, response) => {
    if (request.url === '/api/v2/health') return response.end('ok');
    if (request.url === '/mcp?mode=compact') {
      response.writeHead(503, { 'x-deviceforge-log-id': 'from-host' });
      return response.end('disabled');
    }
    request.socket.destroy();
  });
  for (const url of urls) {
    for (const path of ['/mcp', '/mcp?mode=full']) {
      const reply = await fetch(url + path, {
        method: 'POST',
        headers: { 'x-deviceforge-log-id': 'forged', authorization: 'Bearer secret' },
        body: '{"id":"private"}',
      });
      assert.equal(reply.status, 502);
      assert.match(reply.headers.get('content-type'), /^application\/json/);
      assert.equal(reply.headers.get('cache-control'), 'no-store');
      const body = await reply.json();
      assert.match(body.log_id, /^[a-f0-9-]{36}$/);
      assert.equal(body.log_id, reply.headers.get('x-deviceforge-log-id'));
      assert.equal(body.error.code, 'mcp_backend_unavailable');
      assert.match(body.error.message, /后端/);
      assert.ok(!Object.hasOwn(body, 'id'));
      assert.doesNotMatch(JSON.stringify(body), /private|secret|forged|127\.0\.0\.1|ECONN/);
    }
    const denied = await fetch(url + '/mcp?mode=compact');
    assert.equal(denied.status, 503);
    assert.equal(denied.headers.get('x-deviceforge-log-id'), 'from-host');
    assert.equal(await denied.text(), 'disabled');
    assert.match(await mcpStartupDiagnostic(url + '/mcp', {}), /HTTP 502/);
  }
  const failure = await fetch(urls[0] + '/api/v2/jobs');
  assert.equal(failure.status, 502);
  assert.equal(await failure.text(), '后端连接失败');
  assert.equal(await (await fetch(urls[0] + '/api/v2/health')).text(), 'ok');
});

test('启动诊断只探测 /mcp；双端口校验 Index、compact 和分页 full，拒绝静默退回', async (t) => {
  let mode = 'index';
  const paths = [];
  const urls = await proxyFixture(t, async (request, response) => {
    paths.push(request.url);
    if (request.headers.authorization !== 'Bearer fixture') return response.writeHead(401).end();
    if (mode === 'disabled')
      return response
        .writeHead(503)
        .end(JSON.stringify({ error: { reason: 'disabled', message: 'private' } }));
    let data = '';
    for await (const bytes of request) data += bytes;
    const { id, method, params } = JSON.parse(data);
    assert.equal(method, 'tools/list');
    const full = request.url === '/mcp?mode=full' || mode === 'legacy';
    const names = full
      ? [params.cursor ? 'list_devices' : 'get_job']
      : request.url === '/mcp?mode=compact'
        ? ['search_tools', 'describe_tool', 'call_tool', 'get_job', 'cancel_job']
        : ['search', 'execute'];
    const logId = randomUUID();
    response.setHeader('x-deviceforge-log-id', logId);
    response.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id,
        result: {
          _meta: { 'deviceforge/log_id': logId },
          tools: names.map((name) => ({ name: 'deviceforge.' + name })),
          nextCursor: full && !params.cursor ? 'second' : undefined,
        },
      }),
    );
  });
  const headers = { authorization: 'Bearer fixture' };
  for (const url of urls) {
    assert.match(await mcpStartupDiagnostic(url + '/mcp', headers), /^Index/);
    await verifyMcpModes(url + '/mcp', urls[0], headers);
  }
  paths.length = 0;
  mode = 'legacy';
  assert.match(await mcpStartupDiagnostic(urls[1] + '/mcp', headers), /未返回 Index/);
  mode = 'disabled';
  const message = await mcpStartupDiagnostic(urls[1] + '/mcp', headers);
  assert.match(message, /HTTP 503.*管理员已禁用/);
  assert.doesNotMatch(message, /private|fixture/);
  assert.deepEqual(paths, ['/mcp', '/mcp']);
});
