#!/usr/bin/env node
/**
 * 对一个已启动、已安装 examples/extensions 的隔离宿主运行真实浏览器验收。
 * 只验证关键成功路径；安装与服务生命周期由调用者通过公开 CLI 完成。
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const host = process.argv[2] ?? 'http://127.0.0.1:17030';
const runId = new Date().toISOString().replace(/[:.]/g, '-');
const output = join(root, 'artifacts', 'extensions-acceptance', `browser-${runId}`);
const profile = join(output, 'profile');
await mkdir(output, { recursive: true });
const report = { timestamp: new Date().toISOString(), host, scope: '真实 Headless Chrome + 新 CLI 宿主；设备为公开 SDK 模拟提供者，不含真机', cases: [] };
const cases = report.cases;
let child = null, protocol = null, page = null, active = '', diagnostic = '';
const trace = (message) => console.error(`[extensions-e2e] ${message}`);

const rec = (value) => {
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value));
  return value;
};
async function evaluate(expression) {
  const reply = rec(await page.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }));
  if (reply.exceptionDetails) throw new Error(`页面执行失败：${JSON.stringify(reply.exceptionDetails).slice(0, 1000)}`);
  return reply.result?.value;
}
async function waitFor(expression, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return;
    await delay(80);
  }
  throw new Error(`${label} 未就绪`);
}
async function check(name, run) {
  active = name;
  try { cases.push({ name, passed: true, value: await run() }); }
  catch (error) {
    let state = null;
    try { state = await evaluate(`document.querySelector('[data-extension-automation-output]')?.textContent ?? document.querySelector('[data-extension-device-output]')?.textContent ?? null`); } catch {}
    cases.push({ name, passed: false, error: error instanceof Error ? error.stack ?? error.message : String(error), state });
  }
}
async function goto(pluginId, pageKey, selector) {
  await evaluate(`location.hash = ${JSON.stringify(`#/${pageKey}`)}`);
  await waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)}))`, `${pluginId} 页面`);
  await delay(200);
}
async function clickText(text, rootSelector = 'body') {
  const clicked = await evaluate(`(() => { const root=document.querySelector(${JSON.stringify(rootSelector)}); const b=[...root.querySelectorAll('button')].find((x)=>x.textContent?.trim()===${JSON.stringify(text)} && !x.disabled); if(!b)return false; b.click(); return true; })()`);
  assert.equal(clicked, true, `找不到可点击按钮：${text}`);
}

try {
  const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const executable = process.env.DEVICEFORGE_TEST_BROWSER ?? (await access(chrome).then(() => chrome, () => edge));
  child = spawn(executable, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
  { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stderr.on('data', (chunk) => { diagnostic = (diagnostic + chunk.toString()).slice(-12000); });
  let endpoint = '';
  for (let i = 0; i < 400 && !endpoint; i++) {
    endpoint = diagnostic.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/\S+)/)?.[1] ?? '';
    if (!endpoint) await delay(50);
  }
  assert.ok(endpoint, `验收浏览器未启动：${diagnostic.slice(-400)}`);
  trace('browser-ready');
  const cdp = await import(pathToFileURL(join(root, 'scripts/browser-theme-smoke/cdp.mjs')).href);
  const ws = new URL(endpoint);
  ws.protocol = 'http:'; ws.pathname = '/json/list'; ws.search = '';
  const targets = await (await fetch(ws, { signal: AbortSignal.timeout(10000) })).json();
  const target = targets.find((item) => item.type === 'page');
  assert.ok(target?.webSocketDebuggerUrl, '没有浏览器页面');
  page = await cdp.themeProtocol(target.webSocketDebuggerUrl, { socket_events: [], stages: [] });
  trace('cdp-connected');
  await page.call('Runtime.enable'); await page.call('Page.enable');
  await page.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.call('Page.navigate', { url: host });
  trace('navigated');
  await delay(800);
  await waitFor(`Boolean(document.querySelector('#product-root [data-deviceforge-plugin]'))`, '默认外壳', 30000);
  trace('app-ready');

  await check('P1 界面：公开页面、工作区与两个并发视图实例', async () => {
    await goto('extension_ui_demo', 'extension-ui-showcase', '[data-extension-ui-demo]');
    await waitFor(`document.querySelectorAll('[data-extension-ui-demo] [data-extension-card]').length === 2`, '两个并发视图实例');
    const cards = rec(await evaluate(`({ cards:[...document.querySelectorAll('[data-extension-ui-demo] [data-extension-card]')].map((x)=>x.textContent), workspace: Boolean(document.body.innerText.includes('公开界面扩展示例')) })`));
    assert.ok(cards.cards.some((value) => String(value).includes('并发实例 1')));
    assert.ok(cards.cards.some((value) => String(value).includes('并发实例 2')));
    return cards;
  });

  await check('P1 设备：公开提供者发现模拟终端并取得 echo 写能力终态', async () => {
    await goto('extension_device_demo', 'extension-device-showcase', '[data-extension-device-demo]');
    await clickText('发现模拟设备', '[data-extension-device-demo]');
    await waitFor(`document.querySelector('[data-extension-device-output]')?.textContent?.includes('demo-terminal-1')`, '发现模拟终端');
    await clickText('调用 echo 能力', '[data-extension-device-demo]');
    await waitFor(`document.querySelector('[data-extension-device-output]')?.textContent?.includes('"status": "succeeded"')`, '设备任务终态', 20000);
    const text = String(await evaluate(`document.querySelector('[data-extension-device-output]').textContent`));
    assert.ok(text.includes('来自公开 SDK 的问候'));
    return { output: text.slice(0, 500) };
  });

  await check('P1 自动化：提交多步流程、终态结果和显式取消', async () => {
    await goto('extension_automation_demo', 'extension-automation-showcase', '[data-extension-automation-demo]');
    await clickText('提交流程', '[data-extension-automation-demo]');
    await waitFor(`document.querySelector('[data-extension-automation-output]')?.textContent?.includes('"status": "succeeded"')`, '流程成功终态', 20000);
    let text = String(await evaluate(`document.querySelector('[data-extension-automation-output]').textContent`));
    assert.equal(JSON.parse(text).result.steps.length, 3);
    await evaluate(`(() => { const root=document.querySelector('[data-extension-automation-demo]'); const s=[...root.querySelectorAll('input')].find(x=>x.getAttribute('aria-label')==='步骤数'); const d=[...root.querySelectorAll('input')].find(x=>x.getAttribute('aria-label')==='每步毫秒'); s.value='5'; s.dispatchEvent(new Event('input',{bubbles:true})); d.value='500'; d.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    await clickText('提交流程', '[data-extension-automation-demo]');
    await waitFor(`(() => { const r=document.querySelector('[data-extension-automation-demo]'); const b=[...r.querySelectorAll('button')].find(x=>x.textContent.trim()==='取消当前流程'); return b && !b.disabled; })()`, '取消按钮可用');
    await clickText('取消当前流程', '[data-extension-automation-demo]');
    await waitFor(`document.querySelector('[data-extension-automation-output]')?.textContent?.includes('"status": "cancelled"')`, '流程取消终态', 15000);
    text = String(await evaluate(`document.querySelector('[data-extension-automation-output]').textContent`));
    assert.equal(JSON.parse(text).status, 'cancelled');
    return { flowSteps: 3, cancelled: true };
  });

  await check('P2 递归扩展：A 页面中的宿主浮窗挂载 B 视图，B 自有扩展面出现 C 动作与视图', async () => {
    await goto('extension_owner_demo', 'extension-owner-showcase', '[data-extension-owner-demo]');
    await waitFor(`Boolean([...document.querySelectorAll('[data-extension-owner-demo] [data-surface-toolbar] button')].find((b)=>b.getAttribute('aria-label')==='打开中层面板'))`, '所有者扩展面中的中层贡献');
    await evaluate(`[...document.querySelectorAll('[data-extension-owner-demo] [data-surface-toolbar] button')].find((b)=>b.getAttribute('aria-label')==='打开中层面板').click()`);
    await waitFor(`Boolean(document.querySelector('[data-host-surface-window] [data-extension-middle-demo]'))`, '中层面板宿主浮窗');
    await waitFor(`Boolean([...document.querySelectorAll('[data-host-surface-window] [data-surface-toolbar] button')].find((b)=>b.getAttribute('aria-label')==='叶子视图'))`, '中间层自有扩展面中的叶子贡献');
    await evaluate(`[...document.querySelectorAll('[data-host-surface-window] [data-surface-toolbar] button')].find((b)=>b.getAttribute('aria-label')==='叶子视图').click()`);
    await waitFor(`Boolean(document.querySelector('[data-host-surface-window] [data-extension-leaf-demo]'))`, '第三层叶子视图浮窗');
    const titles = await evaluate(`[...document.querySelectorAll('[data-host-surface-window]')].map((w)=>w.getAttribute('aria-label'))`);
    assert.ok(titles.includes('打开中层面板'));
    assert.ok(titles.includes('叶子视图'));
    return { windowTitles: titles };
  });
  report.passed = cases.every((item) => item.passed);
  if (!report.passed) process.exitCode = 1;
} catch (error) {
  report.passed = false;
  report.fatal = error instanceof Error ? error.stack ?? error.message : String(error);
  cases.push({ name: active || 'e2e-bootstrap', passed: false, error: report.fatal });
  try { report.page_state = await evaluate(`({ href:location.href, text:document.body?.innerText?.slice(0,1500), html:document.body?.innerHTML?.slice(0,1200) })`); } catch {}
  process.exitCode = 1;
} finally {
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  try { page?.close(); protocol?.close(); } catch {}
  if (child && child.exitCode === null) {
    const exited = new Promise((resolveExit) => { child.once('exit', () => resolveExit()); setTimeout(resolveExit, 3000); });
    child.kill();
    await exited;
  }
  console.log(JSON.stringify({ output, passed: report.passed, cases: cases.map((item) => ({ name: item.name, passed: item.passed, error: item.error?.split('\n')[0] ?? null })) }, null, 2));
  process.exit(report.passed === true ? 0 : 1);
}
