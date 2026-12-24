import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer as createPortProbe } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { build, createServer } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { workspacePluginPackages } from './workspace-plugin-packages.ts';

type RecordValue = Record<string, unknown>;
interface Protocol { call(method: string, params?: RecordValue, timeout?: number): Promise<unknown>; close(): void }
interface ProtocolModule { themeProtocol(url: string, evidence: RecordValue): Promise<Protocol> }
const isObj = (v: unknown): v is RecordValue => v !== null && typeof v === 'object' && !Array.isArray(v);
const rec = (v: unknown): RecordValue => { assert.ok(isObj(v)); return v; };
const rectFields = ['x', 'y', 'width', 'height', 'right', 'bottom'] as const;
type Rect = Record<typeof rectFields[number], number>;
function assertRect(value: unknown): asserts value is Rect {
  assert.ok(isObj(value), '浏览器未返回矩形');
  for (const key of rectFields) {
    assert.ok(Number.isFinite(value[key]), `矩形 ${key} 必须是有限数值`);
  }
}
const frontend = fileURLToPath(new URL('../', import.meta.url));
const project = resolve(frontend, '..');
const runId = new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8);
const output = join(project, 'artifacts', 'surfaces', runId);
const bundle = join(output, 'bundle'), profile = join(output, 'browser-profile');
const evidence: RecordValue = { socket_events: [], stages: [] };
const cases: { name: string; passed: boolean; error?: string; value?: unknown }[] = [];
const report: RecordValue = {
  timestamp: new Date().toISOString(),
  scope: '真实 Headless Chrome + 真实 DeviceScreen + 公开扩展面宿主 + 模拟设备；不含 Rust 服务或真机',
  output, cases,
};
let child: ChildProcess | null = null, browser: Protocol | null = null, page: Protocol | null = null;
let diagnostic = '', server: Awaited<ReturnType<typeof createServer>> | null = null;
const ownedPorts: number[] = [];
let activeCase = '';

async function evaluate(expression: string): Promise<unknown> {
  assert.ok(page);
  const reply = rec(await page.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }));
  if (reply['exceptionDetails']) throw new Error(`页面执行失败：${JSON.stringify(reply['exceptionDetails'])}`);
  return rec(reply['result'])['value'];
}
async function wait(expression: string, label: string, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return;
    await delay(40);
  }
  throw new Error(`${label} 未就绪`);
}
async function check(name: string, fn: () => Promise<unknown>) {
  activeCase = name;
  try { cases.push({ name, passed: true, value: await fn() }); }
  catch (error) { cases.push({ name, passed: false, error: error instanceof Error ? error.stack ?? error.message : String(error) }); }
}
async function viewport(width: number, height: number) {
  assert.ok(page);
  await page.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await delay(250);
}
async function box(selector: string) {
  const value = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom} : null; })()`);
  if (value === null || value === undefined) return null;
  assertRect(value);
  return value;
}
async function mouseClick(selector: string, label: string) {
  const rect = await box(selector);
  assert.ok(rect, `${label} 不存在：${selector}`);
  const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
  await page!.call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await page!.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await delay(160);
}
async function dragFromTo(startX: number, startY: number, endX: number, endY: number, steps = 6) {
  await page!.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: startX, y: startY, button: 'left', clickCount: 1 });
  for (let i = 1; i <= steps; i++) {
    await page!.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: startX + (endX - startX) * i / steps,
      y: startY + (endY - startY) * i / steps, button: 'left', buttons: 1 });
    await delay(15);
  }
  await page!.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: endX, y: endY, button: 'left', clickCount: 1 });
  await delay(180);
}
function overlap(left: Rect, right: Rect) {
  return Math.max(0, Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x)) *
    Math.max(0, Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y));
}
async function phoneAndWindow() {
  return {
    phone: await box('[data-harness-canvas="canvas-a"] .media-frame'),
    window: await box('[data-host-surface-window]'),
  };
}
async function registerHarnessPlugin() {
  await evaluate(`window.__h.registerPlugin({ id: 'acme.surface', generation: 1, tools: [
    { id: 'acme.surface.point.view', order: 20, kind: 'view', targetId: 'acme.surface.view', title: '检查工具', icon: 'search', when: 'visible' },
    { id: 'acme.surface.point.command', order: 10, kind: 'command', targetId: 'acme.surface.command', title: '执行动作', icon: 'bolt', when: 'visible' }
  ] })`);
  try {
    await wait(`document.querySelectorAll('[data-surface-toolbar] [data-surface-contribution]').length === 2`, '宿主扩展面贡献');
  } catch (error) {
    report['debug_register'] = await evaluate(`(() => { const h = window.__h.stats();
      return { toolbar: document.querySelector('[data-surface-toolbar]')?.outerHTML, errors: window.__errors, h };
    })()`);
    throw error;
  }
}
async function layoutSnapshot() {
  const snapshot = rec(await evaluate(`(() => {
    const w = document.querySelector('[data-host-surface-window]'); const r = w?.getBoundingClientRect();
    return { selector: Boolean(w), x:r?.x ?? 0, y:r?.y ?? 0, width:r?.width ?? 0, height:r?.height ?? 0,
      right:r?.right ?? 0, bottom:r?.bottom ?? 0, hidden:w?.hidden ?? false,
      state:w?.getAttribute('data-surface-window-state') ?? null, collapsed:w?.getAttribute('data-surface-collapsed') ?? null,
      preferenceKeys:Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).filter(k => k.includes('deviceforge:surfaces')),
      error:window.__errors ?? [] };
  })()`));
  const { preferenceKeys } = snapshot;
  assert.ok(Array.isArray(preferenceKeys) && preferenceKeys.every(key => typeof key === 'string'), '偏好键必须是字符串数组');
  assertRect(snapshot);
  return { ...snapshot, preferenceKeys };
}

try {
  await mkdir(output, { recursive: true });
  const packageAliases = workspacePluginPackages(frontend).aliases;
  await build({
    root: frontend, configFile: false, logLevel: 'warn', plugins: [react(), tailwindcss()],
    resolve: { alias: [{ find: '@', replacement: join(frontend, 'src') }, ...packageAliases] },
    build: { outDir: bundle, emptyOutDir: false, rolldownOptions: {
      input: { harness: join(frontend, 'scripts/canvas-tools-harness.tsx') },
      preserveEntrySignatures: 'strict', output: { entryFileNames: 'assets/[name].js' },
    } },
  });
  const assets = await readdir(join(bundle, 'assets'));
  server = await createServer({ root: bundle, configFile: false, appType: 'custom', logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false } });
  server.middlewares.use('/__surfaces__', (_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    const styles = assets.filter((name) => name.endsWith('.css')).map((name) => `<link rel="stylesheet" href="/assets/${name}">`).join('');
    res.end(`<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>扩展面验收</title>${styles}<body><script>window.__errors=[];window.addEventListener('error',e=>window.__errors.push(e.message));window.addEventListener('unhandledrejection',e=>window.__errors.push(String(e.reason)));</script><script type="module">import * as h from '/assets/harness.js';window.__h=h;await h.mount();</script></body></html>`);
  });
  await server.listen();
  const address = server.httpServer?.address();
  assert.ok(address && typeof address !== 'string');
  ownedPorts.push(address.port);
  const base = `http://127.0.0.1:${address.port}`;
  const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const executable = process.env['DEVICEFORGE_TEST_BROWSER'] ?? (await access(chrome).then(() => chrome, () => edge));
  child = spawn(executable, ['--headless=new', '--disable-gpu', '--in-process-gpu', '--no-first-run',
    '--no-default-browser-check', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stderr?.on('data', (bytes: Buffer) => { diagnostic = (diagnostic + bytes.toString()).slice(-16000); });
  const deadline = Date.now() + 15000;
  let endpoint = '';
  while (!endpoint && Date.now() < deadline) {
    endpoint = diagnostic.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/\S+)/)?.[1] ?? '';
    assert.equal(child.exitCode, null, '验收浏览器提前退出');
    await delay(40);
  }
  assert.ok(endpoint, 'CDP 调试端口未就绪');
  ownedPorts.push(Number(new URL(endpoint).port));
  const cdp = await import(pathToFileURL(join(project, 'scripts/browser-theme-smoke/cdp.mjs')).href) as ProtocolModule;
  browser = await cdp.themeProtocol(endpoint, evidence);
  const targetsUrl = new URL(endpoint); targetsUrl.protocol = 'http:'; targetsUrl.pathname = '/json/list'; targetsUrl.search = '';
  const targets = await (await fetch(targetsUrl)).json() as Array<RecordValue>;
  const initialTarget = targets.find((item) => item['type'] === 'page');
  assert.ok(initialTarget?.['webSocketDebuggerUrl'], '没有可用的初始浏览器页面');
  page = await cdp.themeProtocol(String(initialTarget['webSocketDebuggerUrl']), evidence);
  await page.call('Runtime.enable'); await page.call('Page.enable');
  await viewport(1280, 820);
  const navigate = () => page!.call('Page.navigate', { url: base + '/__surfaces__' });
  report['navigation'] = await navigate();
  if (rec(report['navigation'])['errorText'] === 'net::ERR_ABORTED') {
    await delay(500);
    report['navigation'] = await navigate();
  }
  await delay(500);
  try {
    await wait('Boolean(window.__h && document.querySelector("[data-surface-toolbar]"))', '宿主扩展面工具栏', 15000);
  } catch (error) {
    report['startup_probe'] = await evaluate(`({ href:location.href, title:document.title, ready:document.readyState, errors:window.__errors ?? null,
      h:typeof window.__h, body:document.body?.innerText?.slice(0,1500), html:document.body?.innerHTML?.slice(0,1200) })`).catch((e) => String(e));
    throw error;
  }
  await delay(200);
  let phoneBefore: Rect | null = null;
  let savedAfterResize: Rect | null = null;

  await check('无贡献时保留旧工具组且不出现自建面板', async () => {
    const state = rec(await evaluate(`({ toolbar:Boolean(document.querySelector('[data-surface-toolbar]')),
      items:document.querySelectorAll('[data-surface-toolbar] [data-surface-contribution]').length,
      oldPanel:Boolean(document.querySelector('[data-canvas-panel]')), zoom:Boolean(document.querySelector('[aria-label="画面缩放"]')) })`));
    assert.equal(state.toolbar, true); assert.equal(state.items, 0); assert.equal(state.oldPanel, false); assert.equal(state.zoom, true);
    return state;
  });
  await check('样片无旧贡献：直接注册画布浮窗，缩放、重开、复位不改变投屏矩形', async () => {
    const phone = await box('.media-frame');
    assert.ok(phone);
    const trigger = '[data-surface-contribution="acme.direct.floating"]';
    const close = '[data-host-surface-window] [aria-label="关闭工具窗"]';
    await evaluate('window.__h.registerDirectSurfaceTool("canvas")');
    await wait(`!!document.querySelector('${trigger}')`, '样片工具');
    await mouseClick(trigger, '样片工具');
    await wait('!!document.querySelector("[data-host-surface-window] output")', '直接贡献的视图挂载');
    const target = rec(JSON.parse(String(await evaluate('document.querySelector("[data-host-surface-window] output").textContent'))));
    assert.equal(rec(target.context).mode, 'sample');
    const initial = await layoutSnapshot();
    assert.deepEqual(await box('.media-frame'), phone);
    const corner = await box('[data-surface-resize="sw"]'); assert.ok(corner);
    await dragFromTo(corner.x + 8, corner.y + 8, corner.x - 16, corner.y + 34);
    const changed = await layoutSnapshot();
    assert.ok(changed.width > initial.width && changed.height > initial.height);
    assert.deepEqual(await box('.media-frame'), phone);
    for (const selector of ['.media-frame', '[data-canvas-toolbar]', '[data-studio-dock]']) {
      const region = await box(selector); assert.ok(region);
      assert.equal(overlap(region, changed), 0, selector);
    }
    await mouseClick(close, '关闭');
    assert.deepEqual(await box('.media-frame'), phone);
    await mouseClick(trigger, '再次打开');
    assert.deepEqual(await layoutSnapshot(), changed);
    await mouseClick('[data-host-surface-window] [aria-label="恢复默认布局"]', '复位');
    assert.deepEqual(await layoutSnapshot(), initial);
    await mouseClick(close, '关闭');
    assert.deepEqual(await box('.media-frame'), phone);
    return { phone, initial, changed };
  });
  await evaluate('window.__h.releaseDirectSurfaceTool()');
  await check('模拟投屏会话与全局工作区入口：跨扩展面共用浮窗且不占页面高度', async () => {
    await evaluate('window.__h.setStreaming(true)');
    await wait('!document.querySelector("img[alt*=样片]") && !!document.querySelector(".media-frame")', '会话画面');
    await delay(200);
    const phone = await box('.media-frame'); assert.ok(phone);
    const sizes = [];
    for (const kind of ['canvas', 'workspace']) {
      await evaluate(`window.__h.registerDirectSurfaceTool("${kind}")`);
      const trigger = (kind === 'canvas' ? '[data-canvas-toolbar]' : '[data-surface-floating-outlet]') +
        ' [data-surface-contribution="acme.direct.floating"]';
      await wait(`!!document.querySelector('${trigger}')`, kind + '浮窗入口');
      assert.deepEqual(await box('.media-frame'), phone);
      await mouseClick(trigger, kind);
      await wait('!!document.querySelector("[data-host-surface-window] output")', '独立视图挂载');
      const target = rec(JSON.parse(String(await evaluate('document.querySelector("[data-host-surface-window] output").textContent'))));
      const context = rec(target.context);
      if (kind === 'canvas') {
        assert.equal(context.mode, 'session');
        assert.equal(context.streaming, true);
      } else assert.equal(context.pageId, 'sim.devices');
      const rect = await layoutSnapshot();
      assert.ok(rect.width > 0 && rect.height > 0);
      for (const selector of ['.media-frame', '[data-canvas-toolbar]', '[data-studio-dock]']) {
        const region = await box(selector); assert.ok(region);
        assert.equal(overlap(region, rect), 0, selector);
      }
      assert.deepEqual(await box('.media-frame'), phone);
      await evaluate('window.__h.releaseDirectSurfaceTool()');
      await wait('!document.querySelector("[data-host-surface-window]")', '撤销浮窗');
      assert.deepEqual(await box('.media-frame'), phone);
      sizes.push({ kind, rect });
    }
    return { phone, sizes };
  });
  await evaluate('window.__h.releaseDirectSurfaceTool(); window.__h.setStreaming(false)');
  await delay(200);
  await check('新增工具真实进入宿主工具组，命令可调用', async () => {
    await registerHarnessPlugin();
    await mouseClick('[data-surface-toolbar] button[aria-label="执行动作"]', '执行动作');
    const stats = rec(await evaluate('window.__h.stats()'));
    assert.equal(Array.isArray(stats.commands) && stats.commands.length, 1);
    return { itemCount: 2, commands: stats.commands };
  });
  await check('公开 SDK 直接贡献按条件替代旧入口，能力恢复后撤下重复项', async () => {
    await evaluate('window.__h.registerDirectSurfaceTool()');
    await wait(`Boolean(document.querySelector('[data-surface-toolbar] button[aria-label="直接动作"]'))`, '直接动作出现');
    assert.equal(await evaluate(`document.querySelectorAll('[data-surface-toolbar] button[aria-label="执行动作"]').length`), 0);
    await mouseClick('[data-surface-toolbar] button[aria-label="直接动作"]', '直接动作');
    assert.equal(Number(rec(await evaluate('window.__h.stats()')).directCommands), 1);
    await evaluate('window.__h.setDirectDeviceOnline(false)');
    await wait(`Boolean(document.querySelector('[data-surface-toolbar] button[aria-label="执行动作"]'))`, '旧入口回落');
    assert.equal(await evaluate(`document.querySelectorAll('[data-surface-toolbar] button[aria-label="直接动作"]').length`), 0);
    await evaluate('window.__h.setDirectDeviceOnline(true)');
    await wait(`Boolean(document.querySelector('[data-surface-toolbar] button[aria-label="直接动作"]'))`, '直接贡献恢复');
    assert.equal(await evaluate(`document.querySelectorAll('[data-surface-toolbar] button[aria-label="执行动作"]').length`), 0);
    return {
      directCommands: Number(rec(await evaluate('window.__h.stats()')).directCommands),
      legacyHidden: true,
    };
  });
  await check('打开视图得到宿主非模态浮窗且不遮住或移动手机', async () => {
    const before = await phoneAndWindow();
    assert.ok(before.phone); assert.equal(before.window, null);
    phoneBefore = before.phone;
    // 用真实节点标识点击，不依赖示例或插件 ID。
    const id = await evaluate(`[...document.querySelectorAll('[data-surface-contribution]')].find(b => b.getAttribute('aria-label') === '检查工具')?.getAttribute('data-surface-contribution')`);
    assert.equal(typeof id, 'string');
    await evaluate(`document.querySelector('[data-surface-contribution="${String(id)}"]').click()`);
    await wait('Boolean(document.querySelector("[data-host-surface-window]"))', '宿主浮窗');
    await delay(220);
    const after = await phoneAndWindow();
    assert.ok(after.window);
    assert.ok(after.phone);
    assert.equal(overlap(after.window, after.phone), 0, '浮窗不得与手机相交');
    assert.deepEqual(after.phone, phoneBefore);
    assert.equal(await evaluate(`document.querySelector('[data-host-surface-window]').getAttribute('aria-modal')`), 'false');
    assert.ok(await evaluate(`Boolean(document.querySelector('[data-host-surface-window] [data-surface-content] output'))`), '贡献视图必须真实挂载');
    return { phone: after.phone, window: after.window, overlap: 0 };
  });
  await check('真实指针拖动标题栏和连续缩放，手机矩形不变', async () => {
    const start = await layoutSnapshot();
    const title = await box('[data-surface-titlebar]');
    assert.ok(title);
    await dragFromTo(Number(title.x) + 60, Number(title.y) + 20, Number(title.x) + 30, Number(title.y) + 40);
    const moved = await layoutSnapshot();
    assert.ok(moved.x !== start.x || moved.y !== start.y, '拖动应改变窗口位置');
    const phoneNow = await box('[data-harness-canvas="canvas-a"] .media-frame');
    assert.ok(phoneNow);
    assert.deepEqual(phoneNow, phoneBefore);
    assert.equal(overlap(moved, phoneNow), 0);
    const west = await box('[data-surface-resize="w"]'); assert.ok(west);
    const rightBefore = moved.right;
    await dragFromTo(Number(west.x) + 2, Number(west.y) + 30, Number(west.x) - 36, Number(west.y) + 30, 8);
    const widened = await layoutSnapshot();
    assert.ok(widened.width > moved.width, `左边缩放应增加宽度：${moved.width} -> ${widened.width}`);
    assert.ok(Math.abs(widened.right - rightBefore) <= 1, '西侧缩放应保持右边界');
    const south = await box('[data-surface-resize="s"]'); assert.ok(south);
    const topBefore = widened.y;
    await dragFromTo(Number(south.x) + 60, Number(south.y) + 4, Number(south.x) + 60, Number(south.y) + 26, 6);
    const southResized = await layoutSnapshot();
    assert.ok(southResized.height > widened.height, '底边缩放应增加高度');
    assert.equal(southResized.y, topBefore);
    const sw = await box('[data-surface-resize="sw"]'); assert.ok(sw);
    const rightBeforeSW = southResized.right, topBeforeSW = southResized.y;
    await dragFromTo(Number(sw.x) + 8, Number(sw.y) + 8, Number(sw.x) - 12, Number(sw.y) + 22, 7);
    const both = await layoutSnapshot();
    assert.ok(both.width >= southResized.width && both.height >= southResized.height);
    assert.ok(Math.abs(both.right - rightBeforeSW) <= 1); assert.ok(Math.abs(both.y - topBeforeSW) <= 1);
    assert.deepEqual(await box('[data-harness-canvas="canvas-a"] .media-frame'), phoneBefore);
    assert.equal(overlap(both, phoneNow), 0);
    assert.equal(both.preferenceKeys.length, 1, '只在完成拖动/缩放后写一条偏好');
    savedAfterResize = both;
    return { before: start, moved, widened, southResized, both };
  });
  await check('收起保留挂载，恢复原窗；关闭释放视图并返回入口焦点', async () => {
    await mouseClick('[data-surface-titlebar] button[aria-label="收起工具窗"]', '收起工具窗');
    await wait(`document.querySelector('[data-surface-titlebar] button[aria-label="收起工具窗"]')?.closest('[data-host-surface-window]')?.hidden === true`, '窗口已收起');
    assert.ok(await evaluate(`Boolean(document.querySelector('[data-surface-content] output'))`));
    const id = await evaluate(`[...document.querySelectorAll('[data-surface-contribution]')].find(b => b.getAttribute('aria-label') === '检查工具')?.getAttribute('data-surface-contribution')`);
    await evaluate(`document.querySelector('[data-surface-contribution="${String(id)}"]').click()`);
    await wait(`document.querySelector('[data-host-surface-window]')?.hidden === false`, '窗口恢复');
    await mouseClick('[data-surface-titlebar] button[aria-label="关闭工具窗"]', '关闭工具窗');
    await wait(`!document.querySelector('[data-host-surface-window]')`, '窗口关闭');
    assert.equal(await evaluate(`Boolean(document.querySelector('[data-surface-content]'))`), false);
    assert.equal(await evaluate(`document.activeElement?.getAttribute('aria-label')`), '检查工具', '关闭后焦点应返回工具入口');
  });
  await check('刷新恢复偏好；视口临时限幅不写回，恢复后回到原尺寸', async () => {
    assert.ok(savedAfterResize);
    const savedValue = await evaluate(`(() => { const k=Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).find(k => k.includes('deviceforge:surfaces')); return k ? localStorage.getItem(k) : null; })()`);
    await page!.call('Page.reload');
    await delay(600);
    await wait('Boolean(window.__h && document.querySelector("[data-surface-toolbar]"))', '刷新后的宿主工具栏', 15000);
    await delay(200);
    await registerHarnessPlugin();
    const id = await evaluate(`[...document.querySelectorAll('[data-surface-contribution]')].find(b => b.getAttribute('aria-label') === '检查工具')?.getAttribute('data-surface-contribution')`);
    await evaluate(`document.querySelector('[data-surface-contribution="${String(id)}"]').click()`);
    await wait('Boolean(document.querySelector("[data-host-surface-window]"))', '刷新恢复窗口');
    await delay(220);
    let restored = await layoutSnapshot();
    assert.ok(Math.abs(restored.x - Number(savedAfterResize.x)) <= 2 && Math.abs(restored.y - Number(savedAfterResize.y)) <= 2);
    assert.ok(Math.abs(restored.width - Number(savedAfterResize.width)) <= 2 && Math.abs(restored.height - Number(savedAfterResize.height)) <= 2);
    await viewport(720, 600);
    const beforePref = await evaluate(`(() => { const k=Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).find(k => k.includes('deviceforge:surfaces')); return k ? localStorage.getItem(k) : null; })()`);
    assert.equal(beforePref, savedValue, '视口变化不得覆盖偏好');
    await viewport(1280, 820);
    await delay(300);
    restored = await layoutSnapshot();
    assert.ok(Math.abs(restored.width - Number(savedAfterResize.width)) <= 2 && Math.abs(restored.height - Number(savedAfterResize.height)) <= 2);
    return { savedValue, restored };
  });
  await check('空间不足收至工具组并提示，恢复空间后按原偏好展开', async () => {
    assert.ok(savedAfterResize);
    const saved = await evaluate(`(() => { const k=Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).find(k => k.includes('deviceforge:surfaces')); return k ? localStorage.getItem(k) : null; })()`);
    await viewport(520, 600);
    await wait(`(() => { const w=document.querySelector('[data-host-surface-window]'); return !!w && w.hidden === true && w.getAttribute('data-surface-collapsed') === 'true'; })()`, '空间不足时自动收起');
    const hint = await evaluate(`document.querySelector('[data-surface-space-hint]')?.textContent ?? ''`);
    assert.match(String(hint), /空间不足.*放大窗口/);
    const after = await evaluate(`(() => { const k=Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).find(k => k.includes('deviceforge:surfaces')); return k ? localStorage.getItem(k) : null; })()`);
    assert.equal(after, saved, '自动收起不得覆盖偏好');
    await viewport(1280, 820);
    await wait(`(() => { const w=document.querySelector('[data-host-surface-window]'); return !!w && w.hidden === false && w.getAttribute('data-surface-collapsed') === 'false'; })()`, '空间恢复后自动展开');
    const restored = await layoutSnapshot();
    assert.ok(Math.abs(restored.width - Number(savedAfterResize.width)) <= 2);
    assert.ok(Math.abs(restored.height - Number(savedAfterResize.height)) <= 2);
    return { hint, restored: { width: restored.width, height: restored.height } };
  });
  await check('拖动被取消或窗口失焦时回退且不保存，后续移动不再生效', async () => {
    const baseline = await evaluate(`(() => { const k=Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).find(k => k.includes('deviceforge:surfaces')); return k ? localStorage.getItem(k) : null; })()`);
    const start = await layoutSnapshot();
    const title = await box('[data-surface-titlebar]'); assert.ok(title);
    const x = Number(title.x) + 60, y = Number(title.y) + 20;
    await page!.call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await page!.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x - 24, y: y + 12, button: 'left', buttons: 1 });
    await delay(80);
    await evaluate(`document.querySelector('[data-host-surface-window]').dispatchEvent(new PointerEvent('pointercancel', {bubbles:true,pointerId:1,isPrimary:true}))`);
    await page!.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x - 24, y: y + 12, button: 'left', clickCount: 1 });
    await delay(120);
    let cancelled = await layoutSnapshot();
    assert.equal(cancelled.x, start.x); assert.equal(cancelled.y, start.y);
    assert.equal(await evaluate(`(() => { const k=Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).find(k => k.includes('deviceforge:surfaces')); return k ? localStorage.getItem(k) : null; })()`), baseline);
    await page!.call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await page!.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x - 18, y: y + 10, button: 'left', buttons: 1 });
    await delay(80);
    await evaluate(`window.dispatchEvent(new Event('blur'))`);
    await page!.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x - 18, y: y + 10, button: 'left', clickCount: 1 });
    await delay(120);
    cancelled = await layoutSnapshot();
    assert.equal(cancelled.x, start.x); assert.equal(cancelled.y, start.y);
    assert.equal(await evaluate(`(() => { const k=Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).find(k => k.includes('deviceforge:surfaces')); return k ? localStorage.getItem(k) : null; })()`), baseline);
    return { x: cancelled.x, y: cancelled.y, savedUnchanged: true };
  });
  await check('标签切换释放旧视图，内嵌并列且标注层不抢输入', async () => {
    await evaluate('window.__h.registerLayoutProbe()');
    await wait(`document.querySelectorAll('#layout-probe [data-surface-embedded] button').length === 5`, '五个可见视图');
    await mouseClick('[data-probe=tabs] [role=tab]:last-child', '第二个标签');
    await wait(`document.querySelector('[data-probe=tabs] [data-surface-embedded]')?.dataset.surfaceEmbedded === 'acme.layouts.tabs.beta'`, '切换标签');
    const result = await evaluate(`(() => {
      const button = document.querySelector('[data-probe=overlay] button');
      const rect = button.getBoundingClientRect();
      button.focus();
      return { tabs: document.querySelectorAll('[data-probe=tabs] [data-surface-embedded]').length,
        inline: document.querySelectorAll('[data-probe=inline] button').length,
        focus: document.activeElement === button,
        hit: !!document.elementFromPoint(rect.left + 3, rect.top + 3)?.closest('[data-surface-layout=overlay]') };
    })()`);
    assert.deepEqual(result, { tabs: 1, inline: 2, focus: false, hit: false });
    return result;
  });
  await check('同键选择后菜单向上展开并穿过裁剪区，点击只执行所选动作', async () => {
    await evaluate(`(() => { const select = document.querySelector('[data-probe=menu] select');
      select.value = 'acme.layouts.menu.beta'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    const trigger = '[data-probe=menu] [data-surface-more]';
    await mouseClick(trigger, '菜单触发器');
    const item = '[data-probe=menu] [role=menuitem][aria-label=beta]';
    const menu = await box(item), button = await box(trigger);
    assert.ok(menu && button && menu.bottom <= button.y && menu.y >= 0, '菜单应当向上展开');
    await mouseClick(item, '用户选择的菜单项');
    assert.equal(await evaluate(`document.querySelector('#layout-probe').dataset.action`), 'beta');
    assert.equal(await box(item), null);
    return { menu, button };
  });
  await check('收起/输入法及快捷输入不触发设备输入，浏览器无脚本错误', async () => {
    const stats = rec(await evaluate('window.__h.stats()'));
    assert.equal(stats.deviceInputs, 0);
    assert.ok(Array.isArray(stats.commands), '命令记录必须是数组');
    assert.deepEqual(stats.commands.length, 0, '刷新后的拖动、缩放、 Esc 不得误发命令或设备输入');
    const errors = await evaluate('window.__errors');
    assert.deepEqual(errors, []);
    return { deviceInputs: stats.deviceInputs, commands: stats.commands, errors };
  });
  report['passed'] = cases.every((item) => item.passed);
} catch (error) {
  report['passed'] = false;
  report['fatal'] = error instanceof Error ? error.stack ?? error.message : String(error);
  report['active_case'] = activeCase;
  cases.push({ name: activeCase || 'browser-run', passed: false, error: report['fatal'] as string });
} finally {
  try { if (page) await page.call('Runtime.evaluate', { expression: 'window.__h?.dispose?.()', awaitPromise: true }).catch(() => {}); } catch {}
  try { await browser?.call('Browser.close', {}, 2500); } catch { /* 浏览器退出可能先于确认回执。 */ }
  try { page?.close(); browser?.close(); } catch {}
  child?.stderr?.destroy();
  child?.stdout?.destroy();
  if (child && child.exitCode === null) {
    const exited = new Promise<void>((resolveExit) => {
      child!.once('exit', () => resolveExit());
      setTimeout(resolveExit, 3000);
    });
    setTimeout(() => { if (child?.exitCode === null) child.kill(); }, 1500).unref();
    await exited;
  }
  try { await server?.close(); } catch {}
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  await writeFile(join(output, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
  for (const port of ownedPorts) {
    // Windows 下浏览器主进程退出后调试端口可能稍晚释放，仍占用才判失败。
    let still = true;
    for (let attempt = 0; attempt < 20 && still; attempt++) {
      if (attempt) await delay(100);
      const probe = createPortProbe();
      still = await new Promise<boolean>((done) => {
        probe.once('error', () => done(true));
        probe.listen(port, '127.0.0.1', () => probe.close(() => done(false)));
      });
    }
    if (still) {
      report['port_still_in_use'] = [...((report['port_still_in_use'] as number[] | undefined) ?? []), port];
      report['passed'] = false;
    }
  }
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ output, passed: report['passed'], cases }, null, 2));
  if (report['passed'] !== true) process.exitCode = 1;
}
