import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createFunctionIndex, liveNodes } from '../src/plugins/function-index.ts';
import { forgetCatalog } from '../src/plugins/function-catalog.ts';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const revision = 'e'.repeat(64);
const hint = { id: 'static.old', title: '旧功能', type: 'button' };

// Opt in on hosts with Edge: DEVICEFORGE_TEST_CATALOG_BROWSER=1 node --test ...
test('真实 IndexedDB：跨标签和重启恢复、换修订、旧写入租约及卸载', {
  skip: process.env['DEVICEFORGE_TEST_CATALOG_BROWSER'] !== '1',
}, async () => {
  const { build } = await import('vite');
  const { createDefaultsBrowser } = await import('../scripts/plugin-defaults-browser/browser.ts');
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const temp = await mkdtemp(join(tmpdir(), 'df-catalog-'));
  const launch = () => createDefaultsBrowser(root, join(temp, 'profile'), { socket_events: [] });
  const server = createServer();
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    const output = await build({
      root: join(root, 'frontend'), configFile: false, envFile: false, publicDir: false,
      cacheDir: join(temp, 'cache'), logLevel: 'error',
      build: { write: false, target: 'esnext', lib: {
        entry: join(root, 'frontend/src/plugins/function-index.ts'), formats: ['es'],
      } },
    });
    const chunk = [output].flat().find(b => 'output' in b)?.output.find(c => c.type === 'chunk' && c.isEntry);
    assert.ok(chunk?.type === 'chunk');
    server.on('request', (req, res) => {
      if (req.url === '/index.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(chunk.code);
      return res.end('<!doctype html><meta charset="utf-8"><main><button>公开动作</button><input value="业务数据"><button>仅动态标题</button></main>');
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const url = 'http://127.0.0.1:' + address.port + '/';
    const load = (rev: string, slow = false) => `(async()=>{
      const {createFunctionIndex}=await import('/index.js');
      const index=window.index=createFunctionIndex(()=>{});
      const scope=new AbortController();
      index.start('demo',1,scope.signal);
      index.indexPackage('demo',1,{revision:'${rev}'.repeat(64),discoverControls:async()=>{
        if (${slow}) await new Promise(r=>window.finish=r);
        return [{id:'static.title',title:'公开动作',type:'button',description:'隐私',publicAnchor:true}];
      }});
    })()`;
    const status = 'index.diagnostics("demo").cache.status';
    browser = await launch();
    await browser.navigate(url);
    await browser.evaluate(load('a'));
    await browser.wait(status + '==="saved"', '首次扫描');
    await browser.evaluate(`index.observe(document.querySelector('main'),'demo',1,'view:demo.page',new AbortController().signal)`);
    await browser.wait('JSON.stringify(sessionStorage).includes("view:demo.page")', '容器写入');
    assert.doesNotMatch(String(await browser.evaluate('JSON.stringify(sessionStorage)')), /仅动态标题|业务数据|隐私|publicAnchor/);
    const tab = await browser.newPage(url);
    await tab.wait('document.readyState==="complete" && location.pathname==="/"');
    await tab.evaluate(load('a'));
    await tab.wait(status + '==="hit"');
    assert.equal(await tab.evaluate('index.diagnostics("demo").cache.source'), 'indexedDB');
    assert.deepEqual(await tab.evaluate('index.entries().map(i=>[i.title,i.container,i.nodes.size,!!i.publicAnchor])'),
      [['公开动作','view:demo.page',0,false]]);
    await tab.close();
    await browser.close();
    browser = await launch();
    await browser.navigate(url);
    await browser.evaluate(load('a'));
    await browser.wait(status + '==="hit"', '浏览器重启');
    assert.equal(await browser.evaluate('index.diagnostics("demo").scan.runs'), 0);
    await browser.evaluate(load('b', true));
    await browser.wait('!!window.finish', '新修订缓存未命中');
    assert.equal(await browser.evaluate('index.entries().length'), 0);
    const newer = await browser.newPage(url);
    await newer.wait('document.readyState==="complete" && location.pathname==="/"');
    await newer.evaluate(load('c'));
    await newer.wait(status + '==="saved"');
    await browser.evaluate('finish()');
    await browser.wait(status + '==="unavailable"', '旧修订写入被拒绝');
    await browser.evaluate(load('c'));
    await browser.wait(status + '==="hit"', '新修订未被旧扫描覆盖');
    assert.equal(await newer.evaluate('index.rebuild("demo")'), true);
    assert.equal(await newer.evaluate('index.diagnostics("demo").scan.runs'), 2);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
    await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('重建只撤销本插件旧候选，保留真实节点和声明；旧扫描完成不得回填', async t => {
  const index = createFunctionIndex(() => {});
  const scope = new AbortController();
  const { window } = new JSDOM('<main><button>旧功能</button><button>动态功能</button></main>');
  t.after(() => { scope.abort(); window.close(); });
  index.start('demo', 1, scope.signal, [{ ...hint, id: 'pin', title: '公开声明', publicAnchor: true }]);
  index.start('other', 1, scope.signal);
  index.indexPackage('other', 1, { staticControls: [hint] });
  const other = index.entries().find(i => i.pluginId === 'other');
  let finish!: (items: typeof hint[]) => void;
  let calls = 0;
  let signal: AbortSignal | undefined;
  index.indexPackage('demo', 1, {
    revision, staticControls: [hint, { ...hint, title: '不再提供' }],
    discoverControls: async current => {
      if (++calls === 1) {
        signal = current;
        return new Promise<typeof hint[]>(resolve => { finish = resolve; });
      }
      return [{ ...hint, title: '新功能' }];
    },
  });
  index.observe(window.document.querySelector('main')!, 'demo', 1, 'view:demo.main', scope.signal);
  assert.equal(await index.rebuild('unknown'), false);
  const pending = index.rebuild('demo');
  await Promise.resolve();
  assert.equal(await index.rebuild('demo'), true);
  assert.equal(signal?.aborted, true);
  finish([{ ...hint, title: '过时结果' }]);
  assert.equal(await pending, false);
  assert.equal(index.entries().find(i => i.pluginId === 'other'), other);
  const items = index.entries().filter(i => i.pluginId === 'demo');
  assert.deepEqual(items.filter(i => i.candidate).map(i => i.title), ['新功能']);
  assert.ok(items.some(i => i.id === 'pin' && i.publicAnchor));
  assert.deepEqual(items.flatMap(i => liveNodes(i)).map(([node]) => node.textContent).sort(),
    ['动态功能','旧功能'].sort());
  assert.deepEqual(index.diagnostics('demo').scan, { status: 'complete', runs: 3, found: 1, accepted: 1 });
});

test('存储访问被拒绝时仍能扫描；显式失效、换代和清空都阻止迟到结果', async t => {
  const index = createFunctionIndex(() => {});
  const scope = new AbortController();
  for (const key of ['sessionStorage', 'indexedDB']) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, get() { throw Error('blocked'); } });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  t.after(() => scope.abort());
  index.start('demo', 1, scope.signal);
  for (const action of ['forget', 'replace', 'clear']) {
    let finish!: (items: typeof hint[]) => void;
    const late = new Promise<typeof hint[]>(resolve => { finish = resolve; });
    index.indexPackage('demo', action === 'clear' ? 2 : 1, { revision, discoverControls: () => late });
    if (action === 'forget') await forgetCatalog('demo');
    if (action === 'replace') index.start('demo', 2, scope.signal);
    if (action === 'clear') index.clear();
    finish([hint]); await late;
    assert.equal(index.entries().length, 0);
  }
  index.start('demo', 3, scope.signal);
  index.indexPackage('demo', 3, { revision, discoverControls: async () => [hint] });
  assert.equal(await index.rebuild('demo'), true);
  assert.equal(index.entries().length, 1);
  assert.equal(index.diagnostics('demo').cache.status, 'unavailable');
  index.indexPackage('demo', 3, { revision, discoverControls: async () => { throw Error('private'); } });
  assert.equal(await index.rebuild('demo'), false);
  assert.equal(index.diagnostics('demo').scan.status, 'failed');
  assert.doesNotMatch(JSON.stringify(index.diagnostics('demo')), /private/);
});
