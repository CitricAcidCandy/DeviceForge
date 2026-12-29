import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// 只复制宿主二进制；临时工作目录没有仓库源码或指南文件。
const backend = fileURLToPath(new URL('../', import.meta.url));
// 只使用Cargo锁定且已获取的公开指南库，不回退开发机目录或自动联网。
const host = /^host: (.+)$/m.exec(execFileSync('rustc', ['-vV'], { encoding: 'utf8', windowsHide: true }))?.[1];
assert.ok(host);
const metadata = JSON.parse(execFileSync('cargo', ['metadata', '--locked', '--offline', '--filter-platform', host, '--format-version', '1'], {
  cwd: backend, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 32 * 1024 * 1024,
}));
const guides = metadata.packages.filter((entry) => entry.name === 'deviceforge-plugin-guide');
assert.equal(guides.length, 1, '当前Cargo锁必须唯一确定公开指南库');
const guide = guides[0];
const sdkRoot = resolve(backend, 'vendor/deviceforge-plugin-guide');
assert.equal(guide.source, null);
assert.equal(resolve(guide.manifest_path), join(sdkRoot, 'Cargo.toml'));
const snapshotHash = createHash('sha256').update(await readFile(join(sdkRoot, 'plugin-guide.json'))).digest('hex');
const guideLibrary = await readFile(resolve(dirname(guide.manifest_path), 'src/lib.rs'), 'utf8');
const version = /pub const GUIDE_VERSION: u32 = (\d+);/.exec(guideLibrary);
assert.ok(version, '公开指南库必须声明知识版本');
const guideVersion = Number(version[1]);
const args = process.argv.slice(2);
assert.ok(args.every((value) => value === '--release'), '仅支持 --release 参数');
const profile = args.includes('--release') ? 'release' : 'debug';
const suffix = process.platform === 'win32' ? '.exe' : '';
const source = profile === 'release' && process.platform === 'win32'
  ? resolve(backend, '../artifacts/build-cache/backend/x86_64-pc-windows-msvc/release/apk-server.exe')
  : join(backend, 'target', profile, `apk-server${suffix}`);
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const temporaryRoot = resolve(backend, '../artifacts');
await mkdir(temporaryRoot, { recursive: true });
const temporary = await mkdtemp(join(temporaryRoot, 'deviceforge-guide-'));
const reportPath = resolve(backend, '../artifacts', `plugin-guide-${profile}-${randomUUID()}.json`);
const report = { timestamp: new Date().toISOString(), profile, guide_snapshot_sha256: snapshotHash, passed: false, checks: [] };
const server = createServer();
await new Promise((done, reject) => server.once('error', reject).listen(0, '127.0.0.1', done));
const port = server.address().port;
await new Promise((done) => server.close(done));
const base = `http://127.0.0.1:${port}`;
const binary = join(temporary, `apk-server${suffix}`);
await copyFile(source, binary);
report.binary_sha256 = digest(await readFile(binary));
const environment = { ...process.env };
for (const key of Object.keys(environment)) {
  if (key.startsWith('APK_') || key.startsWith('DEVICEFORGE_')) delete environment[key];
}
Object.assign(environment, {
  APK_BIND: `127.0.0.1:${port}`,
  APK_DATA_DIR: join(temporary, 'data'),
  APK_PLUGIN_DIR: join(temporary, 'plugins'),
  APK_BROWSER_PLUGIN_DIR: join(temporary, 'browser-plugins'),
  DEVICEFORGE_USER_DIR: join(temporary, 'user'),
  DEVICEFORGE_HTTP_RATE: '1000',
});
const child = spawn(binary, [], { cwd: temporary, env: environment, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
report.pid = child.pid;
let stderr = '';
child.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString()).slice(-16384); });
let spawnError;
child.once('error', (error) => { spawnError = error; });
const closed = new Promise((done) => child.once('close', (code, signal) => done({ code, signal })));
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
let requestId = 0;
async function rpc(method, params, endpoint = '/mcp?mode=full') {
  const response = await fetch(base + endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': method,
      ...(params.name ? { 'Mcp-Name': params.name } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++requestId, method, params: {
      ...params,
      _meta: {
        'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientInfo': { name: 'guide-smoke', version: '1' },
        'io.modelcontextprotocol/clientCapabilities': {},
      },
    } }),
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.id, requestId);
  const logId = response.headers.get('x-deviceforge-log-id');
  assert.ok(logId);
  assert.equal(body.result?._meta?.['deviceforge/log_id'] ?? body.error?.data?.log_id, logId);
  return body;
}

try {
  let ready = false;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    assert.equal(child.exitCode, null, '宿主不应提前退出');
    try {
      ready = (await fetch(`${base}/api/v1/health`, { signal: AbortSignal.timeout(500) })).ok;
    } catch {}
    if (ready) break;
    await pause(100);
  }
  assert.ok(ready, '隔离宿主应按期启动');
  const initialized = await rpc('initialize', {
    protocolVersion: '2026-07-28', capabilities: {}, clientInfo: { name: 'guide-smoke', version: '1' },
  });
  assert.match(initialized.result.instructions, /deviceforge\.get_plugin_development_guide/);
  report.checks.push('初始化引导');
  const listed = await rpc('tools/list', {});
  const tool = listed.result.tools.find((entry) => entry.name === 'deviceforge.get_plugin_development_guide');
  assert.ok(tool);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool.annotations.idempotentHint, true);
  report.checks.push('公开只读工具发现');
  const inspect = listed.result.tools.find(entry => entry.name === 'deviceforge.debug_inspect');
  const modes = inspect?.inputSchema?.properties?.parameters?.properties?.function_index?.oneOf;
  assert.ok(Array.isArray(modes));
  for (const name of ['overview','list','explain']) assert.ok(JSON.stringify(modes).includes('"' + name + '"'));
  const action = listed.result.tools.find(entry => entry.name === 'deviceforge.debug_ui_action');
  assert.ok(action?.description.includes('rebuild_index'));
  report.checks.push('功能索引查询、解释与重建 MCP 契约');
  const topics = ['overview', 'manifest', 'sdk', 'lifecycle', 'examples', 'packaging', 'dependencies', 'validation', 'studio-ui'];
  const serviceTerms = {
    'frontend/sdk': ['whenAvailable', 'callTyped', 'interface ServiceRef', 'interface ServiceFeatureDiagnostic', 'ServerServiceAccess'],
    'frontend/lifecycle': ['30 秒', '10 秒', '5 秒', 'cleanupErrors', '同步死循环'],
    'frontend/examples': ['service-consumer.mjs', 'guide_service_consumer.status'],
    'backend/manifest': ['protocol_version=6', 'services: None'],
    'backend/sdk': ['serve_once_with_services', 'ServiceClient'],
    'backend/lifecycle': ['深度上限 8', '4 个活动后代'],
  };
  serviceTerms['frontend/sdk'].push('registerFeature', 'publicAnchor', 'sources', 'persistentIndex', 'IndexedDB',
    'feature-index.json', 'createLink', 'revealLink', 'rebuildIndex');
  serviceTerms['frontend/validation'] = ['feature_links', 'anchors', 'last_reveal', 'rebuild_index', 'nextOffset'];
  const snapshot = JSON.parse(await readFile(join(sdkRoot, 'plugin-guide.json'), 'utf8'));
  assert.equal(snapshot.guide_version, guideVersion);
  assert.equal(snapshot.compatibility_version, guideVersion);
  for (const topic of ['sdk', 'examples', 'validation']) {
    serviceTerms[`frontend/${topic}`].push('sessionVersion === 1', 'session.authorized', 'navigation.grantTarget(');
  }
  report.documents = [];
  for (const target of ['frontend', 'backend', 'fullstack']) {
    for (const topic of topics) {
      const reply = await rpc('tools/call', { name: tool.name, arguments: { target, topic } });
      assert.notEqual(reply.result.isError, true);
      const data = reply.result.structuredContent;
      assert.equal(data.target, target);
      assert.equal(data.topic, topic);
      assert.equal(data.guide_version, guideVersion);
      assert.equal(data.guide_compatibility_version, snapshot.compatibility_version);
      assert.equal(data.host_version, initialized.result.serverInfo.version, '直启宿主应使用 Rust 编译版本');
      assert.equal(data.frontend_sdk_version, 2);
      assert.deepEqual(data.backend_task_protocol_versions, [1, 2, 3, 4, 6]);
      assert.deepEqual(data.backend_session_protocol_versions, [5]);
      assert.deepEqual(data.release_format_versions, [1, 2]);
      assert.deepEqual(data.release_host_api_versions, [2]);
      assert.deepEqual(data.available_topics, topics);
      for (const term of ['release.json', '/api/v1/capabilities', 'catalog', 'DEVICEFORGE_PLUGIN_RESOURCES', 'configuration_required', '旧单组件']) {
        assert.ok(data.fullstack_workflow.includes(term), `配套流程缺少 ${term}`);
      }
      assert.equal(data.documents.length, target === 'fullstack' ? 2 : 1);
      for (const document of data.documents) {
        assert.ok(document.content.length > 100);
        assert.equal(document.topic, topic);
        assert.ok(target === 'fullstack' ? ['frontend', 'backend'].includes(document.target) : document.target === target);
        if (topic === 'studio-ui') {
          assert.equal(data.studio_ui_source, 'host');
          if (document.target === 'frontend') assert.ok(document.content.includes('WorkbenchButton'));
          continue;
        }
        const expected = snapshot.documents.find(d => d.target === document.target && d.topic === topic)?.content;
        assert.ok(expected);
        assert.deepEqual(Object.keys(document).sort(), ['content', 'target', 'topic']);
        // Git 在 Windows 检出时可能将 Markdown 转为 CRLF，JSON 字符串中的转义换行不变。
        assert.equal(digest(document.content.replaceAll('\r\n', '\n')), digest(expected.replaceAll('\r\n', '\n')),
          '重编宿主必须返回本次固定文档的完整内容（仅统一换行）');
        for (const term of serviceTerms[`${document.target}/${topic}`] ?? []) {
          assert.ok(document.content.includes(term), `${document.target}/${topic} 的真实 MCP 正文缺少 ${term}`);
        }
        report.documents.push({ target: document.target, topic, bytes: Buffer.byteLength(document.content), sha256: digest(document.content) });
      }
      report.checks.push(`${target}/${topic}`);
    }
  }
  report.guide_version = guideVersion;
  report.unique_documents = new Set(report.documents.map((document) => `${document.target}/${document.topic}`)).size;
  assert.equal(report.unique_documents, 16);
  report.checks.push('十六篇嵌入正文与当前源码摘要一致及服务组合知识自包含');
  const defaultTopic = await rpc('tools/call', { name: tool.name, arguments: { target: 'frontend' } });
  assert.equal(defaultTopic.result.structuredContent.topic, 'overview');
  report.checks.push('默认主题');
  const overview = await rpc('tools/call', { name: 'deviceforge.execute',
    arguments: { id: tool.name, arguments: { target: 'frontend' } } }, '/mcp');
  assert.match(overview.result.content[0].text, /studio-ui/);
  assert.match(overview.result.structuredContent.studio_ui.actions, /WorkbenchButton/);
  const studio = await rpc('tools/call', { name: 'deviceforge.execute',
    arguments: { id: tool.name, arguments: { target: 'frontend', topic: 'studio-ui' }, result: { detail: 'full' } } }, '/mcp');
  assert.match(studio.result.structuredContent.documents[0].content, /WorkbenchSelect/);
  report.checks.push('Index 默认文本与结构化选型、独立 Studio 主题');
  for (const argumentsValue of [{}, { target: 'unknown' }, { target: 'frontend', topic: null }, { target: 'backend', path: '../../private' }]) {
    const reply = await rpc('tools/call', { name: tool.name, arguments: argumentsValue });
    assert.ok(reply.error || reply.result.isError === true);
  }
  report.checks.push('非法参数与任意路径拒绝');
  const jobs = await fetch(`${base}/api/v2/jobs`, { signal: AbortSignal.timeout(3000) });
  assert.equal(jobs.status, 200);
  assert.deepEqual((await jobs.json()).data, []);
  report.checks.push('指南查询未产生任务');
  const stopping = await fetch(`${base}/api/v2/system/shutdown`, { method: 'POST', signal: AbortSignal.timeout(3000) });
  assert.equal(stopping.status, 200);
  const exit = await Promise.race([closed, pause(10000).then(() => { throw new Error('宿主退出超时'); })]);
  assert.equal(exit.code, 0);
  report.exit = exit;
  const released = createServer();
  await new Promise((done, reject) => released.once('error', reject).listen(port, '127.0.0.1', done));
  await new Promise((done) => released.close(done));
  report.checks.push('宿主零退出与端口释放');
  assert.equal(report.binary_sha256, digest(await readFile(binary)));
  report.passed = true;
} catch (error) {
  report.error = { name: error.name, message: error.message };
  report.stderr = stderr;
  process.exitCode = 1;
} finally {
  if (child.exitCode === null && !spawnError) {
    child.kill();
    report.forced_exit = await closed;
  }
  const within = relative(temporaryRoot, resolve(temporary));
  assert.ok(within && !within.startsWith('..') && !isAbsolute(within), '临时目录清理不得越界');
  assert.equal(dirname(resolve(temporary)), temporaryRoot);
  await rm(temporary, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  report.temporary_removed = true;
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`插件指南真实宿主验证：${report.passed ? '通过' : '失败'}，${reportPath}`);
}
