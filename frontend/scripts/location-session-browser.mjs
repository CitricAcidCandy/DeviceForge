import { exercisePlatform } from './open-platform-browser.mjs';
// Node 24: node frontend/scripts/location-session-browser.mjs
// 仅在内存中提供定位实现和测试页面。无需 Vite、宿主服务、安装目录或业务插件。
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { exercise } from './location-session-browser-cases.mjs';

const frontend = resolve(import.meta.dirname, '..');
const base = resolve(frontend, '../.tmp');
const origin = 'https://location-session.invalid';
const assets = new Map([['/', { contentType: 'text/html', body: '<!doctype html><meta charset=utf-8><body></body>' }]]);
for (const name of ['reveal-feedback', 'control-shadow', 'location-highlight', 'location-geometry', 'location-overlays']) {
  const source = await readFile(join(frontend, `src/plugins/${name}.ts`), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true,
  } });
  assets.set(`/${name}.ts`, { contentType: 'text/javascript', body: outputText });
}

async function cached(folder, file) {
  const path = join(process.env.LOCALAPPDATA, folder);
  for (const entry of (await readdir(path)).sort().reverse()) {
    const candidate = join(path, entry, file);
    if (await stat(candidate).then(s => s.isFile(), () => false)) return candidate;
  }
  throw Error(`找不到 ${file}，可通过 LOCATE_PLAYWRIGHT、LOCATE_CHROMIUM 指定本地路径`);
}
const pw = process.env.LOCATE_PLAYWRIGHT || await cached('npm-cache/_npx', 'node_modules/playwright-core/index.mjs');
const exe = process.env.LOCATE_CHROMIUM || await cached('ms-playwright', 'chrome-headless-shell-win64/chrome-headless-shell.exe');
await mkdir(base, { recursive: true });
const temp = await mkdtemp(join(base, 'location-session-browser-'));
process.env.TMPDIR = process.env.TEMP = process.env.TMP = temp;
// 构建真实插件管理器到内存；插件和工作台实例仅存在于本次测试文档。
const { build } = await import('vite');
const result = await build({ root: frontend, plugins: [(await import('@tailwindcss/vite')).default()], define: { 'process.env.NODE_ENV': JSON.stringify('production') }, configFile: false, envFile: false, publicDir: false, logLevel: 'error',
  build: { write: false, minify: false, lib: { entry: join(frontend, 'scripts/open-platform-harness.mjs'), formats: ['es'] } } });
for (const chunk of [result].flat().flatMap(output => output.output)) {
  if (chunk.type === 'asset' && chunk.fileName.endsWith('.css')) {
    assets.set('/host.css', { contentType: 'text/css', body: chunk.source });
  }
  if (chunk.type === 'chunk') assets.set('/' + (chunk.isEntry ? 'manager.js' : chunk.fileName),
    { contentType: 'text/javascript', body: chunk.code });
}
const example = process.env.LOCATE_EXAMPLE;
if (example) assets.set('/guide.js', { contentType: 'text/javascript', body: await readFile(example) });
let browser;
try {
  const { chromium } = await import(pathToFileURL(pw));
  browser = await chromium.launch({ executablePath: exe, headless: true, args: [
    '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-crash-reporter',
  ] });
  console.log(`Chromium ${browser.version()}`);
  for (const [width, height, dpr] of [[390, 740, 2], [1440, 920, 1]]) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr,
      serviceWorkers: 'block', reducedMotion: 'no-preference', locale: 'zh-CN' });
    const errors = [];
    try {
      await ctx.routeWebSocket(/.*/, socket => { errors.push('unexpected WebSocket'); return socket.close(); });
      await ctx.route('**/*', route => {
        const request = route.request(), url = new URL(request.url());
        const asset = url.origin === origin && request.method() === 'GET' && assets.get(url.pathname);
        if (asset) return route.fulfill(asset);
        errors.push(`unexpected request ${url.origin}`);
        return route.abort();
      });
      const page = await ctx.newPage();
      page.setDefaultTimeout(4000);
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(origin);
      await exercise(page, dpr);
      await exerciseManager(page, !!example);
      await exercisePlatform(page, origin);
      assert.deepEqual(errors, []);
      console.log(`PASS ${width}x${height} DPR=${dpr}, unexpected requests/errors=0`);
    } catch (error) {
      console.error(`FAIL ${width}x${height}`, errors);
      process.exitCode = 1;
      console.error(error.stack);
    } finally { await ctx.close(); }
  }
} finally {
  await browser?.close();
  if (dirname(temp) === base && temp.startsWith(join(base, 'location-session-browser-')))
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}

async function exerciseManager(page, withExample) {
  await page.goto(origin);
  const checks = await page.evaluate(async withExample => {
    const { createPluginManager } = await import('/manager.js');
    const life = new AbortController();
    const root = document.createElement('main'); document.body.append(root);
    const host = { apiVersion: 2, signal: life.signal, onDispose: fn => fn };
    const manager = createPluginManager({ host, panelTarget: () => root, componentTarget: () => root });
    const load = async plugin => {
      manager.register({ id: plugin.id, plugin, trusted: true });
      await manager.load(plugin.id);
    };
    let consumer, count = 0;
    await load({ id: 'finder', version: '1', apiVersion: 2, panels: [], async activate(ctx) { consumer = ctx; } });
    await load({ id: 'workspace', version: '1', apiVersion: 2, panels: [
      { id: 'workspace.tools', title: '工具面板', async mount(container) {
        const shell = document.createElement('div'); container.append(shell);
        const inner = document.createElement('section'); shell.attachShadow({ mode: 'open' }).append(inner);
        const shadow = inner.attachShadow({ mode: 'open' });
        shadow.innerHTML = '<aside aria-label="工作侧栏"><nav aria-label="导航菜单"><button role="menuitem" aria-label="切换视图">切换视图</button></nav></aside>' +
          '<section role="toolbar" aria-label="格式工具栏"><select aria-label="选择颜色"><option>默认</option></select></section>' +
          '<section role="region" aria-label="编辑工作区"><input aria-label="搜索文字"></section>';
        shadow.addEventListener('click', () => count++);
        window.targets = shadow;
        return () => shell.remove();
      } },
    ] });
    await manager.mount('workspace', 'workspace.tools');
    const entries = (await consumer.plugins.list()).find(p => p.pluginId === 'workspace').locations;
    const verified = [];
    let last;
    for (const el of window.targets.querySelectorAll('[aria-label]')) {
      const entry = entries.find(l => l.title === el.ariaLabel);
      if (!entry) throw Error(`missing ${el.ariaLabel}: ${entries.map(e => e.title)}`);
      const session = await consumer.navigation.locate(entry);
      if (session.authorized || last && !last.signal.aborted) throw Error('incorrect isolation');
      await session.highlight({ borderWidth: 4, until: 'manual' });
      const b = el.getBoundingClientRect(), mark = document.querySelector('[data-deviceforge-reveal]').getBoundingClientRect();
      if (Math.abs(mark.left + 7 - b.left) > 1 || Math.abs(mark.width - 14 - b.width) > 1 ||
          Math.abs(mark.top + 7 - b.top) > 1 || Math.abs(mark.height - 14 - b.height) > 1) throw Error(`misaligned ${entry.title}`);
      last = session; verified.push(entry.title);
    }
    // 旧面板不调用 SDK；真实卸载/重建跨过索引批处理周期，仍只跟随同一语义。
    const input = window.targets.querySelector('input');
    const parent = input.parentElement;
    input.remove();
    await new Promise(resolve => setTimeout(resolve, 130));
    if (document.querySelector('[data-deviceforge-reveal]')) throw Error('stale target');
    parent.append(input.cloneNode(true));
    await new Promise(resolve => setTimeout(resolve, 220));
    if (last.signal.aborted || !document.querySelector('[data-deviceforge-reveal]')) throw Error('rebind');
    await manager.unload('workspace');
    if (count || !last.signal.aborted || document.querySelector('[data-deviceforge-reveal]')) throw Error('unload or input');
    if (withExample) {
      const plugin = (await import('/guide.js')).default({ id: 'guide', version: '1.0.0' });
      await load(plugin); await manager.mount(plugin.id, plugin.panels[0].id);
    }
    window.closeFixture = () => manager.dispose();
    return verified;
  }, withExample);
  assert.equal(checks.length, 7);
  if (withExample) {
    await page.keyboard.press('Alt+Shift+l');
    for (const title of ['第一步', '第二步']) {
      await page.waitForFunction(title => {
        const node = [...document.querySelectorAll('[tabindex]')].find(e => e.textContent === title);
        const mark = document.querySelector('[data-deviceforge-reveal]');
        return node && mark && document.querySelector('[data-deviceforge-location-overlay]') &&
          Math.abs(node.getBoundingClientRect().top - mark.getBoundingClientRect().top - 8) < 2;
      }, title).catch(async error => {
        console.error(title, await page.evaluate(() => ({ status: document.body.innerText, active: document.activeElement.outerHTML.slice(0,170),
          nodes: [...document.querySelectorAll('[tabindex],[data-deviceforge-reveal],[data-deviceforge-location-overlay]')].map(el => [el.tagName, el.textContent.slice(0,18), el.getBoundingClientRect().top]) })));
        throw error;
      });
      // 浏览器可能保留上一文档的顺序导航起点。实际用键盘移入指定区域。
      await page.keyboard.press('Tab');
      if (!await page.evaluate(title => document.activeElement.textContent === title, title))
        await page.keyboard.press('Shift+Tab');
    }
    await page.waitForFunction(() => !document.querySelector('[data-deviceforge-reveal],[data-deviceforge-location-overlay]'));
  }
  await page.evaluate(() => window.closeFixture());
  console.log(`  manager: ${checks.join(' / ')} / unload${withExample ? ' / SDK example' : ''}`);
}
