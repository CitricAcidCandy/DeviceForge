import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createFunctionIndex, liveNodes } from '../src/plugins/function-index.ts';
import { scanInstalledControls } from '../src/app/scan-installed-controls.ts';
import { forgetCatalog } from '../src/plugins/function-catalog.ts';
import { extractStaticControls } from '../src/plugins/static-controls.ts';

const revision = 'a'.repeat(64);
const origin = 'http://localhost';
const entry = origin + '/api/v2/plugin-installations/browser/demo/revisions/' + revision + '/assets/dist/entry.js';
const hint = { id: 'example', type: 'button', title: '新建项目' };

test('双文案候选只绑定当前精确名称；复用节点、其他视图、换代不沿用旧命中', async t => {
  const { window } = new JSDOM('<main><button aria-label="读取应用列表">读取</button></main><aside></aside>');
  const index = createFunctionIndex(() => {});
  const lifetime = new AbortController();
  t.after(() => { lifetime.abort(); window.close(); });
  const root = window.document.querySelector('main')!;
  const button = root.querySelector('button')!;
  const staticControls = extractStaticControls(`jsx('button',{'aria-label':loaded?'重新读取应用列表':'读取应用列表'})`);
  index.start('demo',1,lifetime.signal);
  index.indexPackage('demo',1,{ staticControls });
  index.observe(root,'demo',1,'view:tools',lifetime.signal);
  const read = index.entries().find(i=>i.title==='读取应用列表')!;
  const reload = index.entries().find(i=>i.title==='重新读取应用列表')!;
  assert.equal(liveNodes(read).length,1);
  assert.equal(liveNodes(reload).length,0);
  button.setAttribute('aria-label','重新读取应用列表');
  assert.equal(liveNodes(read).length,0);
  await new Promise(resolve=>setTimeout(resolve,100));
  assert.equal(liveNodes(reload).length,1);
  const other = window.document.querySelector('aside')!;
  other.append(button.cloneNode(true));
  index.observe(other,'demo',1,'view:other',lifetime.signal);
  assert.equal(liveNodes(reload).length,1);
  index.start('demo',2,lifetime.signal);
  assert.equal(liveNodes(reload).length,0);
  assert.equal(index.observing(reload,'view:tools'),false);
});

test('同修订扫描只读取确定的 JS 依赖及字面量懒加载分包，不执行模块', async () => {
  const visited: string[] = [];
  const controls = await scanInstalledControls(entry, origin, async (url, options) => {
    assert.equal(options?.redirect, 'error');
    visited.push(String(url));
    const body = url === entry ? `import p from './main.js';import './main.js';
      import '../../outside.js';import 'https://example.invalid/secret.js';import('./lazy.js');export default p;
      import('../../outside.js');import('./'+id+'.js');import('./arg.js'+id);import('https://bad/chunk.js');
      const hint = "import('./text.js')"; /* import('./comment.js') */ obj.import('./method.js');
      export * from './extra.mjs';` :
      String(url).endsWith('/lazy.js') ? `jsx('button',{children:'懒加载功能'}); import('./entry.js')` :
      `import {jsx as h} from 'react/jsx-runtime';throw Error('must not execute');h('button',{children:'新建项目'});`;
    return new Response(body, { headers: { 'content-type': 'text/javascript;charset=utf-8' } });
  });
  assert.deepEqual(visited, [entry, ...['main.js','lazy.js','extra.mjs'].map(path => entry.replace('entry.js',path))]);
  assert.deepEqual(controls.map(c => c.title), [hint.title, '懒加载功能']);
  assert.deepEqual(await scanInstalledControls(entry, 'https://example.invalid', async () => { throw Error(); }), []);
});

test('无修订运行包不跟随懒加载；不可用分包不阻断后续发现，超过 250 个入口仍可搜索', async () => {
  const legacy = origin + '/api/v2/browser-plugins/demo/runs/test/assets/entry.js';
  const visits: string[] = [];
  const items = await scanInstalledControls(legacy, origin, async url => {
    visits.push(String(url));
    if (String(url).endsWith('bad.js')) throw new Error('missing chunk');
    const text = url === legacy ? "import('./lazy.js');import './bad.js';import './rest.js';" :
      Array.from({length:310}, (_, i) => "jsx('button',{children:'命令" + i + "'})").join(';');
    return new Response(text, {headers:{'content-type':'application/javascript'}});
  });
  assert.equal(visits.length,3);
  assert.equal(items.length,310);
});

test('功能区域和别名随修订缓存，过时的窄索引、敏感别名和非控件类型不会复用', t => {
  const { window } = new JSDOM('', { url: origin });
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: window.sessionStorage });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
    window.close();
  });
  window.sessionStorage.setItem('deviceforge:controls:2:demo', JSON.stringify({revision,items:[hint]}));
  const first = createFunctionIndex(() => {});
  const scope = new AbortController();
  first.start('demo', 1, scope.signal);
  const types = ['group','toolbar','form','dialog','menu','tablist','heading','range','region','log','row'];
  first.indexPackage('demo',1,{revision,staticControls:types.map((type, i) => ({
    id:'static.'+i, title:'功能'+i, type, keywords:['公开别名','公开别名','密码','Bearer somestring'],
  }))});
  assert.deepEqual(first.entries().map(i=>i.type), types.slice(0,-2));
  assert.doesNotMatch(JSON.stringify(window.sessionStorage),/密码|somestring|新建项目/);
  const second = createFunctionIndex(() => {});
  second.start('demo',2,scope.signal);
  second.indexPackage('demo',2,{revision});
  assert.deepEqual(second.entries().map(i=>i.type), types.slice(0,-2));
  assert.deepEqual(second.entries()[0]?.keywords, ['公开别名']);
  scope.abort();
});

test('异步索引补绑定已挂载的结构标题，不收录其他标题；实际文案改变后拒绝定位', async t => {
  const { window } = new JSDOM('<div><h2>其他动态标题</h2><section><h2>配置管理</h2></section><h3>SQL 设置</h3></div>');
  const root = window.document.querySelector('div')!;
  const scope = new AbortController();
  t.after(() => { scope.abort(); window.close(); });
  const index = createFunctionIndex(() => {});
  index.start('demo',1,scope.signal);
  index.observe(root,'demo',1,'view:demo',scope.signal);
  assert.equal(index.entries().length,0);
  index.indexPackage('demo',1,{ discoverControls:async () => [
    {id:'static.region',type:'region',title:'配置管理'}, {id:'static.h3',type:'heading',title:'SQL 设置'},
  ] });
  await new Promise(resolve => setTimeout(resolve,120));
  const items = index.entries();
  assert.deepEqual(items.map(i => i.title),['配置管理','SQL 设置']);
  assert.deepEqual(items[1]?.keywords,['SQL设置']);
  assert.deepEqual(items.map(i => liveNodes(i)[0]?.[0].localName),['section','h3']);
  root.querySelector('h3')!.textContent = '其他动态内容';
  assert.equal(liveNodes(items[1]!).length,0);
});

test('同修订刷新恢复未挂载线索；不缓存业务文本、权限、输入或 DOM，升级失效，旧异步结果不能回填', async t => {
  const { window } = new JSDOM('<main></main>', { url: origin });
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: window.sessionStorage });
  const signals: AbortController[] = [];
  t.after(() => {
    signals.forEach(s => s.abort());
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
    else Reflect.deleteProperty(globalThis,'sessionStorage');
    window.close();
  });
  const create = () => {
    const index = createFunctionIndex(() => {});
    const scope = new AbortController();
    signals.push(scope);
    index.start('demo', 1, scope.signal);
    return { index, scope };
  };
  const first = create();
  first.index.indexPackage('demo', 1, { revision, staticControls: [{ ...hint, publicAnchor:true, description:'不应缓存' }] });
  const root = window.document.querySelector('main')!;
  const tree = root.attachShadow({mode:'open'});
  tree.innerHTML = '<button data-df-control-id="example">新建项目</button><input placeholder="搜索" value="秘密输入"><button>仅动态标题</button>';
  first.index.observe(root, 'demo', 1, 'view:demo.main', first.scope.signal);
  await Promise.resolve();
  const item = first.index.entries().find(i=>i.title === hint.title)!;
  assert.equal(liveNodes(item).length, 1);
  assert.equal(item.container, 'view:demo.main');
  assert.doesNotMatch(JSON.stringify(window.sessionStorage), /秘密输入|动态标题|不应缓存|publicAnchor|搜索/);
  first.scope.abort();
  const second = create();
  second.index.indexPackage('demo', 1, {revision});
  const [restored] = second.index.entries();
  assert.equal(restored?.locationId,item.locationId);
  assert.equal(restored?.container,item.container);
  assert.equal(restored?.nodes.size,0);
  assert.ok(!restored?.publicAnchor);
  tree.innerHTML = '<button data-df-control-id="different">新建项目</button>' +
    '<button data-df-control-id="example">其他业务</button>';
  second.index.observe(root, 'demo', 1, 'view:demo.main', second.scope.signal);
  assert.equal(liveNodes(restored!).length, 0, '同名按钮或同 ID 但语义不同，均不能代替原控件');
  assert.equal(second.index.diagnostics('demo').excluded.identity_mismatch, 1);
  second.scope.abort();
  const next = create();
  let finish!: (value: typeof hint[]) => void;
  const old = new Promise<typeof hint[]>(r => {finish=r;});
  next.index.indexPackage('demo',1,{revision:'b'.repeat(64),discoverControls:()=>old});
  assert.equal(next.index.entries().length,0);
  assert.equal(window.sessionStorage.length,0);
  next.scope.abort();
  finish([hint]); await old;
  assert.equal(window.sessionStorage.length,0);
  const legacy = create();
  legacy.index.indexPackage('demo',1,{staticControls:[hint]});
  assert.equal(legacy.index.entries().length,1);
  assert.equal(window.sessionStorage.length,0);
  forgetCatalog('demo');
});
