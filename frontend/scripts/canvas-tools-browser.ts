import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer as createPortProbe } from 'node:net';
import { basename, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { build, createServer } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { workspacePluginPackages } from './workspace-plugin-packages.ts';

type RecordValue = Record<string, unknown>;
interface Protocol {
  call(method: string, params?: RecordValue, timeout?: number): Promise<unknown>;
  close(): void;
}
interface ProtocolModule {
  themeProtocol(url: string, evidence: RecordValue): Promise<Protocol>;
}
const isObj = (v: unknown): v is RecordValue => v !== null && typeof v === 'object' && !Array.isArray(v);
const rec = (v: unknown): RecordValue => { assert.ok(isObj(v)); return v; };

const frontend = fileURLToPath(new URL('../', import.meta.url));
const project = resolve(frontend, '..');
const runId = new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8);
const output = join(project, 'artifacts', 'canvas-tools', runId);
const bundle = join(output, 'bundle');
const profile = join(output, 'browser-profile');
const evidence: RecordValue = { socket_events: [], stages: [] };
const cases: { name: string; passed: boolean; error?: string; value?: unknown }[] = [];
const geometry: RecordValue[] = [];
const report: RecordValue = {
  timestamp: new Date().toISOString(),
  scope: '真实 Headless Chrome + 产品 DeviceScreen 组件 + 模拟设备目录；不含 Rust 服务或真机',
  output,
  cases,
  geometry,
};

let child: ChildProcess | null = null;
let browser: Protocol | null = null;
let page: Protocol | null = null;
let diagnostic = '';
const ownedPorts: number[] = [];
const server = await createServer({
  root: bundle,
  configFile: false,
  appType: 'custom',
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, hmr: false },
});
await mkdir(output, { recursive: true });

async function evaluate(expression: string): Promise<unknown> {
  assert.ok(page);
  try {
    const reply = rec(await page.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }));
    if (reply['exceptionDetails']) throw new Error(JSON.stringify(reply['exceptionDetails']));
    return rec(reply['result'])['value'];
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)} :: expr=${expression.slice(0, 120)}`);
  }
}
async function wait(expression: string, label: string, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return;
    await delay(40);
  }
  throw new Error(`${label} 未就绪`);
}
async function check(name: string, fn: () => Promise<unknown>) {
  try {
    cases.push({ name, passed: true, value: await fn() });
  } catch (error) {
    cases.push({ name, passed: false, error: error instanceof Error ? error.message : String(error) });
  }
}
async function setViewport(width: number, height: number, dpr = 1) {
  assert.ok(page);
  await page.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
  await delay(180);
}
async function assertZeroOverlap(label: string, canvasId = 'canvas-a') {
  const m = rec(await evaluate(`window.__h.measure(${JSON.stringify(canvasId)})`));
  geometry.push({ label, canvasId, ...m });
  const overlaps = rec(m['overlaps']);
  for (const [k, v] of Object.entries(overlaps)) {
    assert.equal(v, 0, `${label} [${canvasId}] ${k} 交叠面积应为 0，实际 ${String(v)}`);
  }
  return m;
}
async function released(port: number) {
  const probe = createPortProbe();
  try {
    await new Promise<void>((done, fail) => {
      probe.once('error', fail);
      probe.listen(port, '127.0.0.1', done);
    });
    return true;
  } catch {
    return false;
  } finally {
    if (probe.listening) await new Promise<void>((done) => probe.close(() => done()));
  }
}

try {
  const packageAliases = workspacePluginPackages(frontend).aliases;
  await build({
    root: frontend,
    configFile: false,
    logLevel: 'warn',
    plugins: [react(), tailwindcss()],
    resolve: { alias: [{ find: '@', replacement: join(frontend, 'src') }, ...packageAliases] },
    build: {
      outDir: bundle,
      emptyOutDir: false,
      rolldownOptions: {
        input: { harness: join(frontend, 'scripts/canvas-tools-harness.tsx') },
        preserveEntrySignatures: 'strict',
        output: { entryFileNames: 'assets/[name].js' },
      },
    },
  });
  const assets = await readdir(join(bundle, 'assets'));
  server.middlewares.use('/__canvas_tools__', (_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    const styles = assets.filter((n) => n.endsWith('.css')).map((n) => `<link rel="stylesheet" href="/assets/${n}">`).join('');
    res.end(`<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>画布工具隔离验收</title>${styles}<body><script>window.__errors=[];window.addEventListener('error',e=>window.__errors.push(e.message));window.addEventListener('unhandledrejection',e=>window.__errors.push(String(e.reason)));</script><script type="module">import * as h from '/assets/harness.js';window.__h=h;await h.mount();</script></body></html>`);
  });
  await server.listen();
  const address = server.httpServer?.address();
  assert.ok(address && typeof address !== 'string');
  ownedPorts.push(address.port);
  const base = `http://127.0.0.1:${address.port}`;
  const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const executable = process.env['DEVICEFORGE_TEST_BROWSER'] ?? (await access(chrome).then(() => chrome, () => edge));
  child = spawn(executable, [
    '--headless=new', '--disable-gpu', '--in-process-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stderr?.on('data', (b: Buffer) => { diagnostic = (diagnostic + b.toString()).slice(-16000); });
  const deadline = Date.now() + 15000;
  let endpoint = '';
  while (!endpoint && Date.now() < deadline) {
    endpoint = diagnostic.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/\S+)/)?.[1] ?? '';
    assert.equal(child.exitCode, null, '验收浏览器提前退出');
    await delay(40);
  }
  assert.ok(endpoint, 'CDP 调试端口未就绪');
  ownedPorts.push(Number(new URL(endpoint).port));
  const cdpMod = await import(pathToFileURL(join(project, 'scripts/browser-theme-smoke/cdp.mjs')).href) as ProtocolModule;
  browser = await cdpMod.themeProtocol(endpoint, evidence);
  const origin = new URL(endpoint);
  origin.protocol = 'http:';
  origin.pathname = '/json/new';
  origin.search = '?' + encodeURIComponent(base + '/__canvas_tools__');
  const res = await fetch(origin, { method: 'PUT', signal: AbortSignal.timeout(10000) });
  const target = rec(await res.json());
  page = await cdpMod.themeProtocol(String(target['webSocketDebuggerUrl']), evidence);
  await page.call('Runtime.enable');
  await page.call('Page.enable');
  await setViewport(1280, 820, 1);
  const consoleCheck = await evaluate('({ hasH: Boolean(window.__h), errors: window.__errors, html: document.body.innerHTML.slice(0, 300) })').catch((e) => String(e));
  report['initial_probe'] = consoleCheck;
  await wait('Boolean(window.__h && document.querySelector("[data-canvas-toolbar]"))', '画布工具组', 15000);
  await delay(100);

  // 防止 JSON 序列化 DOMRect 原型不可枚举：直接用 measure() 返回普通对象
  const m1 = await evaluate(`window.__h.measure('canvas-a')`);
  void m1;
  await evaluate(`(() => {
    window.__canvasNode = document.querySelector('[data-harness-canvas="canvas-a"] canvas');
    window.__videoNode = document.querySelector('[data-harness-canvas="canvas-a"] video');
    return true;
  })()`);

  await check('1. 无贡献时原布局不变', async () => {
    const m = await assertZeroOverlap('1-no-contrib');
    assert.equal(m['buttons'], 0);
    assert.equal(await evaluate('document.querySelector("[data-canvas-panel]")'), null);
    return m;
  });

  await check('2. 单插件直接命令动作与带搜索框视图', async () => {
    await evaluate(`window.__h.registerPlugin({
      id: 'plug_a',
      tools: [
        { id: 'plug_a.check', order: 10, kind: 'command', targetId: 'plug_a.cmd', title: '检查', icon: 'bolt', when: 'visible', trackFallback: true },
        { id: 'plug_a.search', order: 20, kind: 'view', targetId: 'plug_a.view', title: '搜索', icon: 'search', when: 'visible' },
      ]
    })`);
    const debugStats = await evaluate('window.__h.stats()');
    await wait('document.querySelectorAll("[data-canvas-button]").length === 2', '单插件按钮 ' + JSON.stringify(debugStats));
    await evaluate('document.querySelector(\'button[aria-label="检查"]\').click()');
    await wait('window.__h.stats().commands.length === 1', '命令执行');
    await evaluate('document.querySelector(\'button[aria-label="搜索"]\').click()');
    await wait('Boolean(document.querySelector("[data-canvas-panel]"))', '搜索工具窗');
    const m = await assertZeroOverlap('2-single-view-open-1280x820');
    assert.equal(await evaluate('window.__h.stats().deviceInputs'), 0);
    return m;
  });

  await check('3. 键盘、中文输入法组合、粘贴、快捷键、滚轮隔离', async () => {
    const result = await evaluate(`(() => {
      const input = document.querySelector('[data-canvas-panel] input[type="search"]');
      input.focus();
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: 'n' }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing: true }));
      const panelStillOpenAfterImeEsc = Boolean(document.querySelector('[data-canvas-panel]'));
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '你' }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }));
      input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true }));
      input.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }));
      return { panelStillOpenAfterImeEsc, deviceInputs: window.__h.stats().deviceInputs };
    })()`);
    assert.deepEqual(result, { panelStillOpenAfterImeEsc: true, deviceInputs: 0 });
    return result;
  });

  await check('4. 视图互斥切换、关闭按钮、再次点击、Esc、焦点恢复', async () => {
    await evaluate(`document.querySelector('[data-canvas-panel]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    await wait('!document.querySelector("[data-canvas-panel]")', 'Esc 关闭');
    assert.equal(await evaluate('document.activeElement?.getAttribute("aria-label")'), '搜索');
    await evaluate('document.querySelector(\'button[aria-label="搜索"]\').click()');
    await wait('Boolean(document.querySelector("[data-canvas-panel]"))', '再次打开');
    await evaluate('document.querySelector(\'button[aria-label="搜索"]\').click()');
    await wait('!document.querySelector("[data-canvas-panel]")', '再次点击收起');
    await evaluate('document.querySelector(\'button[aria-label="搜索"]\').click()');
    await wait('Boolean(document.querySelector("[data-canvas-panel]"))', '重新打开用于关闭按钮');
    await evaluate('document.querySelector(\'button[aria-label="关闭画布工具"]\').click()');
    await wait('!document.querySelector("[data-canvas-panel]")', '关闭按钮关闭');
    return true;
  });

  await check('5. 多插件排序、同序稳定 ID 与更多溢出', async () => {
    await evaluate(`window.__h.registerPlugin({
      id: 'plug_b',
      tools: [
        { id: 'plug_b.z', order: 5, kind: 'command', targetId: 'plug_b.cz', title: '乙', icon: 'list', when: 'visible' },
        { id: 'plug_b.a', order: 5, kind: 'command', targetId: 'plug_b.ca', title: '甲', icon: 'terminal', when: 'visible' },
        { id: 'plug_b.v2', order: 15, kind: 'view', targetId: 'plug_b.view2', title: '工具二', icon: 'wrench', when: 'visible' },
        { id: 'plug_b.x1', order: 30, kind: 'command', targetId: 'plug_b.cx1', title: '扩展一', icon: 'crosshair', when: 'visible' },
        { id: 'plug_b.x2', order: 40, kind: 'command', targetId: 'plug_b.cx2', title: '扩展二', icon: 'bolt', when: 'visible' },
        { id: 'plug_b.x3', order: 50, kind: 'command', targetId: 'plug_b.cx3', title: '扩展三', icon: 'bolt', when: 'visible' },
      ]
    })`);
    await setViewport(460, 760, 1);
    await wait('Boolean(document.querySelector(\'button[aria-label="更多画布工具"]\'))', '更多按钮');
    const order = await evaluate(`[...document.querySelectorAll('[data-canvas-toolbar] [data-canvas-tool-id]')].map(b => b.getAttribute('data-canvas-tool-id'))`);
    assert.ok(Array.isArray(order) && order.length >= 1);
    assert.equal(order[0], 'plug_b.a', '同序应按稳定 ID 升序排列');
    return { order };
  });

  await check('6. 横屏、竖屏、宽窄窗口、DPI=2 与零交叠量测', async () => {
    await setViewport(1280, 820, 1);
    await evaluate('document.querySelector(\'button[aria-label="搜索"]\').click()');
    await wait('Boolean(document.querySelector("[data-canvas-panel]"))', '宽屏打开');
    await assertZeroOverlap('6-wide-portrait-dpr1');
    await setViewport(1280, 820, 2);
    await assertZeroOverlap('6-wide-portrait-dpr2');
    await evaluate('window.__h.setLandscape(true)');
    await delay(180);
    await assertZeroOverlap('6-wide-landscape-dpr2');
    await evaluate('window.__h.setLandscape(false)');
    await setViewport(380, 740, 2);
    await assertZeroOverlap('6-narrow-380x740-dpr2');
    await setViewport(1280, 820, 1);
    return true;
  });

  await check('7. 适应窗口与手动缩放 (1.5x) 不改变用户缩放偏好且零交叠', async () => {
    await evaluate(`(() => {
      const sel = document.querySelector('[data-canvas-toolbar] select');
      sel.value = '1.5';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await delay(200);
    const m = await assertZeroOverlap('7-zoom-1.5');
    assert.equal(await evaluate('document.querySelector("[data-canvas-toolbar] select").value'), '1.5');
    assert.equal(await evaluate('window.__h.stats().zoomStorage'), '1.5');
    return m;
  });

  await check('8. 离线、权限变化与双画布实例隔离（含旧顶栏回退）', async () => {
    const s0 = rec(await evaluate('window.__h.stats()'));
    await evaluate('window.__h.setDualMode(true)');
    await wait('Boolean(document.querySelector("[data-harness-canvas=\\"canvas-b\\"]"))', '双画布挂载');
    await delay(150);
    const sAfterDual = rec(await evaluate('window.__h.stats()'));
    await evaluate('window.__h.setDeviceOnline(window.__h.refs.devA, false)');
    await delay(120);
    const s1 = rec(await evaluate('window.__h.stats()'));
    const domErr = await evaluate('window.__errors');
    assert.ok(!(s1['fallbackHeader'] as string[]).includes('plug_a'), `离线后连接应保留，s0.disc=${JSON.stringify(s0['disconnects'])} sDual.disc=${JSON.stringify(sAfterDual['disconnects'])} s1.disc=${JSON.stringify(s1['disconnects'])} errs=${JSON.stringify(domErr)}`);
    await evaluate('window.__h.abortCanvas("canvas-b")');
    await delay(120);
    const s2 = rec(await evaluate('window.__h.stats()'));
    assert.ok(!(s2['fallbackHeader'] as string[]).includes('plug_a'), `关闭其中一个画布不得误恢复重复顶栏按钮，s2=${JSON.stringify(s2['fallbackHeader'])}`);
    await evaluate('window.__h.setDualMode(false)');
    await evaluate('window.__h.setDeviceOnline(window.__h.refs.devA, true, true)');
    await delay(150);
    return { s1Connects: s1['connects'], s2Disconnects: s2['disconnects'] };
  });

  await check('9. 非法 Schema、冒用所有者、缺少命令/视图全部拦截', async () => {
    await evaluate(`window.__h.registerPlugin({
      id: 'plug_bad',
      tools: [
        { id: 'plug_bad.schema', order: 1, kind: 'command', targetId: 'plug_bad.c', title: '坏', icon: 'bolt', when: 'visible', invalidData: { kind: 'command', title: '', icon: 'bolt', when: 'visible', commandId: 'plug_bad.c' } },
        { id: 'plug_bad.spoof', order: 2, kind: 'command', targetId: 'plug_a.cmd', title: '冒用', icon: 'bolt', when: 'visible', spoofOwner: true },
        { id: 'plug_bad.miss', order: 3, kind: 'view', targetId: 'plug_bad.missing', title: '缺失', icon: 'search', when: 'visible', missingTarget: true },
      ]
    })`);
    await delay(100);
    const ids = await evaluate(`[...document.querySelectorAll('[data-canvas-toolbar] [data-canvas-tool-id]')].map(b => b.getAttribute('data-canvas-tool-id'))`);
    assert.ok(!(ids as string[]).some((id) => id.startsWith('plug_bad.')));
    return ids;
  });

  await check('10. 异步挂载竞态、播放器/会话身份保持与热卸载无残留', async () => {
    await setViewport(1280, 820, 1);
    await evaluate('window.__h.setDualMode(false)');
    await delay(150);
    await evaluate('document.querySelector(\'button[aria-label="关闭画布工具"]\')?.click()');
    await delay(80);
    await wait('Boolean(document.querySelector(\'button[aria-label="搜索"]\'))', '搜索按钮恢复');
    await evaluate('window.__h.armDelayMount()');
    await evaluate('document.querySelector(\'button[aria-label="搜索"]\').click()');
    await wait('Boolean(document.querySelector("[data-canvas-panel]"))', '延迟挂载打开');
    await evaluate('document.querySelector(\'button[aria-label="关闭画布工具"]\').click()');
    await wait('!document.querySelector("[data-canvas-panel]")', '延迟挂载关闭');
    await evaluate('window.__h.resolveDelayedMount()');
    await delay(80);
    const lateStats = rec(await evaluate('window.__h.stats()'));
    assert.equal(lateStats['lateMountDisposed'], 1, '晚到 mount 必须立即释放');
    assert.equal(lateStats['savedInstances'], 0, 'transient 实例不得写入持久化存档');

    // 验证播放器 DOM 节点身份从未被重建
    const sameNodes = await evaluate(`({
      canvasSame: window.__canvasNode === document.querySelector('[data-harness-canvas="canvas-a"] canvas'),
      videoSame: window.__videoNode === document.querySelector('[data-harness-canvas="canvas-a"] video'),
    })`);
    assert.deepEqual(sameNodes, { canvasSame: true, videoSame: true });

    // 热卸载全部插件后无 DOM/订阅/实例残留
    await evaluate('window.__h.unregisterPlugin("plug_a"); window.__h.unregisterPlugin("plug_b"); window.__h.unregisterPlugin("plug_bad");');
    await wait('document.querySelectorAll("[data-canvas-button]").length === 0', '热卸载清空按钮');
    const afterStats = rec(await evaluate('window.__h.stats()'));
    assert.equal(afterStats['workspaceInstances'], 0);
    assert.equal(afterStats['deviceInputs'], 0);
    assert.deepEqual(await evaluate('window.__errors'), []);
    return { lateStats, sameNodes, afterStats };
  });

  report['passed'] = cases.every((c) => c.passed);
  if (!report['passed']) process.exitCode = 1;
} catch (error) {
  report['passed'] = false;
  report['error'] = error instanceof Error ? error.message : String(error);
  report['page_errors'] = await evaluate('window.__errors').catch(() => null);
  report['page_text'] = await evaluate('document.body?.innerText?.slice(0, 1000)').catch(() => null);
  process.exitCode = 1;
} finally {
  await evaluate('window.__h?.dispose()').catch(() => {});
  page?.close();
  if (browser) await browser.call('Browser.close', {}, 5000).catch(() => {});
  browser?.close();
  const stopDeadline = Date.now() + 5000;
  while (child && child.exitCode === null && child.signalCode === null && Date.now() < stopDeadline) await delay(50);
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill();
    await delay(300);
  }
  const listener = server.httpServer;
  if (listener && 'closeAllConnections' in listener) listener.closeAllConnections();
  await server.close();
  report['ports'] = await Promise.all(ownedPorts.map(async (port) => ({ port, released: await released(port) })));
  const subpath = relative(output, profile);
  if (profile.startsWith(output + sep) && !subpath.startsWith('..') && basename(profile) === 'browser-profile') {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
  report['completed_at'] = new Date().toISOString();
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ passed: report['passed'], output, total: cases.length, passedCount: cases.filter((c) => c.passed).length, failed: cases.filter((c) => !c.passed), ports: report['ports'] }, null, 2));
  process.exit(report['passed'] ? 0 : 1);
}
