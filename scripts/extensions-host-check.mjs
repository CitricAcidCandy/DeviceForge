#!/usr/bin/env node
/** 对已启动并安装 examples/extensions 的宿主核对 MCP 指南、设备提供者与自动化任务。 */
import assert from 'node:assert/strict';
import { fullMcpUrl } from './mcp-endpoint.mjs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const host = process.argv[2] ?? 'http://127.0.0.1:17030';
const mcp = fullMcpUrl(process.argv[3] ?? 'http://127.0.0.1:17032/mcp');
const output = resolve(process.argv[4] ?? join(root, 'artifacts/extensions-acceptance/host-report.json'));
const report = { timestamp: new Date().toISOString(), host, mcp, scope: '真实安装后的公开 HTTP/MCP；设备示例为模拟提供者；不含真机', cases: [] };
const cases = report.cases;
async function rpc(method, params) {
  const response = await fetch(mcp, { method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  assert.equal(response.status, 200, `MCP ${method} HTTP ${response.status}`);
  const payload = await response.json();
  assert.ok(!payload.error, `MCP ${method} 失败：${JSON.stringify(payload.error)}`);
  return payload.result;
}
async function call(name, args) {
  return rpc('tools/call', { name, arguments: args });
}
async function valueOf(result) {
  assert.equal(result.isError ?? false, false, `工具失败：${result.content?.[0]?.text}`);
  return result.structuredContent ?? JSON.parse(result.content[0].text);
}
async function job(id) { return (await (await fetch(`${host}/api/v2/jobs/${encodeURIComponent(id)}`)).json()).data; }
async function waitJob(id, wanted) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    const current = await job(id);
    if (wanted.includes(current.status)) return current;
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  throw new Error(`任务 ${id} 未达到 ${wanted.join('/')}`);
}
async function check(name, run) {
  try { cases.push({ name, passed: true, value: await run() }); }
  catch (error) { cases.push({ name, passed: false, error: error instanceof Error ? error.stack ?? error.message : String(error) }); }
}

const tools = (await rpc('tools/list', {})).tools;
await check('安装后的公开 MCP 工具目录包含三个扩展示例入口', async () => {
  const names = tools.map((tool) => tool.name);
  for (const name of ['plugin.extension_device_demo.server.discover', 'plugin.extension_device_demo.server.probe',
    'plugin.extension_automation_demo.server.run_flow']) assert.ok(names.includes(name), `缺少 ${name}`);
  const guide = tools.find((tool) => tool.name === 'deviceforge.get_plugin_development_guide');
  assert.match(guide?.description ?? '', /扩展面|浮窗/);
  assert.match(guide?.description ?? '', /features/);
  return { extensionTools: names.filter((name) => name.startsWith('plugin.extension_')).sort() };
});
await check('MCP 指南正文与实际 SDK 快照一致', async () => {
  const snapshot = JSON.parse(await readFile(join(root, 'backend/vendor/deviceforge-plugin-guide/plugin-guide.json'), 'utf8'));
  const guides = [];
  for (const target of ['frontend', 'backend', 'fullstack']) {
    for (const topic of ['overview', 'sdk', 'examples', 'validation']) {
      const result = await valueOf(await call('deviceforge.get_plugin_development_guide', { target, topic }));
      assert.equal(result.guide_version, snapshot.guide_version);
      assert.equal(result.guide_compatibility_version, snapshot.compatibility_version);
      for (const document of result.documents) {
        const expected = snapshot.documents.find((entry) => entry.target === document.target && entry.topic === document.topic);
        assert.ok(expected, `快照缺少 ${document.target}/${document.topic}`);
        assert.equal(document.content, expected.content);
      }
      guides.push({ target, topic, documents: result.documents.length, revision: result.guide_revision, source: result.guide_source });
    }
  }
  return { guideVersion: snapshot.guide_version, compatibilityVersion: snapshot.compatibility_version,
    queries: guides.length, snapshot_sha256: snapshot.content_sha256 };
});
await check('公开设备提供者发现模拟终端，echo 写能力任务成功且结果一致', async () => {
  const providers = (await (await fetch(`${host}/api/v2/device-providers`)).json()).data;
  const provider = providers.find((item) => item.definition.platform === 'demo');
  assert.ok(provider, '当前目录没有 demo 平台');
  assert.equal(provider.definition.capabilities.find((item) => item.id === 'echo')?.access, 'write');
  const refreshed = (await (await fetch(`${host}/api/v2/device-providers/${encodeURIComponent(provider.id)}/refresh`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ generation: provider.generation }) })).json()).data;
  const device = refreshed.devices.find((item) => item.reference.local_id === 'demo-terminal-1');
  assert.equal(device?.state, 'online');
  const accepted = (await (await fetch(`${host}/api/v2/device-actions`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ provider_id: provider.id, generation: provider.generation, device_id: device.reference.local_id,
      capability: 'echo', version: 1, input: { message: 'host acceptance' } }) })).json()).data;
  const done = await waitJob(accepted.id, ['succeeded', 'failed', 'cancelled']);
  assert.equal(done.status, 'succeeded');
  assert.equal(done.result.echo, 'host acceptance');
  assert.equal(done.result.simulated, true);
  return { provider: provider.id, platform: provider.definition.platform, device: device.reference.local_id, job: done.id, status: done.status, result: done.result };
});
await check('自动化流程经 MCP 提交后成功终态；慢流程可显式取消', async () => {
  const accepted = await valueOf(await call('plugin.extension_automation_demo.server.run_flow', { steps: 3, delay_ms: 15, label: 'host-check' }));
  const done = await waitJob(accepted.id, ['succeeded', 'failed', 'cancelled']);
  assert.equal(done.status, 'succeeded');
  assert.equal(done.result.steps.length, 3);
  const slow = await valueOf(await call('plugin.extension_automation_demo.server.run_flow', { steps: 5, delay_ms: 500, label: 'cancel-check' }));
  const cancel = await valueOf(await call('deviceforge.cancel_job', { id: slow.id }));
  assert.equal(cancel.id, slow.id);
  const cancelled = await waitJob(slow.id, ['succeeded', 'failed', 'cancelled']);
  assert.equal(cancelled.status, 'cancelled');
  return { succeeded: { job: done.id, steps: done.result.steps.length }, cancelled: { job: cancelled.id, status: cancelled.status } };
});
await check('示例安装记录与实际启用状态存在', async () => {
  const installations = (await (await fetch(`${host}/api/v2/plugin-installations`)).json()).data;
  const ids = ['extension_ui_demo', 'extension_device_demo', 'extension_automation_demo',
    'extension_owner_demo', 'extension_middle_demo', 'extension_leaf_demo'];
  const found = ids.map((id) => {
    const entry = installations.find((item) => item.id === id);
    assert.ok(entry, `未安装 ${id}`);
    assert.equal(entry.enabled, true, `未启用 ${id}`);
    return { id, version: entry.version, revision: entry.revision, status: entry.status, enabled: entry.enabled };
  });
  assert.ok(installations.find((item) => item.id === 'deviceforge_devices')?.version === '0.1.8');
  assert.ok(installations.find((item) => item.id === 'deviceforge_device_views')?.version === '0.1.4');
  return found;
});
report.passed = cases.every((item) => item.passed);
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ output, passed: report.passed, cases: cases.map((item) => ({ name: item.name, passed: item.passed, error: item.error?.split('\n')[0] ?? null })) }, null, 2));
process.exit(report.passed ? 0 : 1);
