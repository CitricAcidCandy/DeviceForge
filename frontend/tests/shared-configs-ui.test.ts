import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';
import { createConfigClient, type SharedConfigEditor } from '../plugins/business-kit/src/shared-configs/client.ts';

test('sync panel, editor disposal and revision-safe conflict retry', async t => {
  const imports = registerCompositionStartupImports();
  const page = new JSDOM('<main></main>', {url:'http://unit.test/',pretendToBeVisual:true});
  const w = page.window;
  const previous = new Map<string,PropertyDescriptor|undefined>();
  for (const [key,value] of Object.entries({window:w,document:w.document,navigator:w.navigator,
    Element:w.Element,HTMLElement:w.HTMLElement,Node:w.Node,NodeFilter:w.NodeFilter,
    HTMLInputElement:w.HTMLInputElement,HTMLButtonElement:w.HTMLButtonElement,HTMLFormElement:w.HTMLFormElement,
    DocumentFragment:w.DocumentFragment,MutationObserver:w.MutationObserver,Event:w.Event,CustomEvent:w.CustomEvent,
    getComputedStyle:w.getComputedStyle.bind(w),IS_REACT_ACT_ENVIRONMENT:true})) {
    previous.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
    Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  }
  const restore = () => {
    imports.dispose(); w.close();
    for (const [key,descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis,key,descriptor);
      else Reflect.deleteProperty(globalThis,key);
    }
  };
  const {installPublicUi} = await import('../src/app/public-ui.ts');
  const remove = installPublicUi();
  const {createRoot} = await import('react-dom/client');
  const target = w.document.querySelector('main')!;
  const root = createRoot(target);
  t.after(async () => {
    try { await act(async () => root.unmount()); await remove(); }
    finally { restore(); }
  });
  const {SyncSettings} = await import('../plugins/settings/src/view/sync-settings.tsx');
  const {Manager} = await import('../plugins/business-kit/src/shared-configs/manager.tsx');
  const source = 'https://unit.test';
  const item = {plugin:'browser.test',id:'alpha',enabled:true,personal:{a:1},workspace:{b:1},effective:{},
    checked_at:1234567890000,error:'offline',source};
  const state = {auto:true,interval_secs:30,sources:[source],items:[item]};
  const entry = {id:'alpha',name:'Alpha',kind:'config',source,version:'1.0.0',applies_to:[],
    details:{revision:'r1',schema_version:1,schema:{type:'object'}}};
  const actions: string[] = [];
  const revisions:string[] = [];
  const subscriptions:string[] = [];
  let stream:AbortSignal|undefined;
  let merged:unknown;
  const client = createConfigClient({async request(spec,signal) {
    if (spec.path.endsWith('/events')) {
      stream = signal;
      return new Response(new ReadableStream());
    }
    const body = JSON.parse(spec.body || '{}');
    if (body.action) actions.push(body.action);
    const ok = (data:unknown) => Response.json({data});
    switch(body.action) {
      case 'subscribe': subscriptions.push(body.plugin); return ok(state);
      case 'catalog': return ok({entries:[entry],total:1});
      case 'fetch_version': return ok({entry,content:{n:1}});
      case 'publish':
        revisions.push(body.expected_revision);
        if (body.expected_revision==='r1') return Response.json({error:{code:'conflict',details:{
          entry:{...entry,version:'1.0.1',details:{...entry.details,revision:'r2'}},content:{n:3,other:true}
        }}},{status:409});
        merged=body.content;
        return ok({...entry,version:body.version});
      default: return ok(state);
    }
  }});
  const click = async (label:string) => {
    const button = [...target.querySelectorAll('button')].find(b=>b.textContent===label);
    assert.ok(button,label);
    await act(async () => button.click());
  };
  await act(async () => root.render(createElement(SyncSettings,{client})));
  assert.match(target.textContent!,/offline/);
  assert.equal(target.querySelector('input[type=number]')?.getAttribute('min'),'15');
  for (const label of ['立即同步','取消同步','清除个人覆盖','清除工作区覆盖']) await click(label);
  assert.deepEqual(actions,['refresh','cancel','override','workspace']);
  const settingsStream = stream;
  let disposed = 0;
  const signals:AbortSignal[] = [];
  const editor:SharedConfigEditor = (node,props) => {
    signals.push(props.signal);
    node.textContent='自定义控件';
    props.onChange({n:2});
    return () => {disposed++;};
  };
  await act(async () => root.render(createElement(Manager,{client,entry,targets:['browser:test','server:alpha'],Form:()=>null,getEditor:()=>editor})));
  assert.ok(settingsStream?.aborted);
  assert.equal(target.querySelector('main pre'),null);
  await click('订阅管理');
  const plugins = target.querySelector('select')!;
  assert.deepEqual([...plugins.options].map(o => o.value),['browser.test','alpha']);
  await click('保存订阅');
  assert.deepEqual(subscriptions,['browser.test']);
  await click('编辑配置');
  await click('自定义');
  assert.match(target.textContent!,/自定义控件/);
  await click('JSON');
  assert.equal(disposed,1);
  assert.ok(signals[0]?.aborted);
  const token = target.querySelector<HTMLInputElement>('input[type=password]')!;
  token.value='first';
  await click('发布新版本');
  assert.equal(token.value,'');
  const choice = target.querySelector<HTMLSelectElement>('[role=dialog] select')!;
  choice.value='local';
  await act(async () => { choice.dispatchEvent(new w.Event('change',{bubbles:true})); });
  token.value='retry';
  await click('确认合并并发布');
  assert.deepEqual(revisions,['r1','r2']);
  assert.deepEqual(merged,{n:2,other:true});
  await act(async () => root.render(null));
  const entries=Array.from({length:95},(_,n)=>({...entry,id:'demo_'+n,name:'测试配置 '+n,
    details:{...entry.details,schema:{properties:{devices:{title:'设备列表'}}}}}));
  const devices=Array.from({length:102},(_,n)=>({model:'Phone '+n,display:{width:1080}}));
  const sample={...client,catalog:async()=>({entries,total:entries.length}),
    fetchVersion:async()=>({entry:entries[0],content:{devices}})};
  await act(async()=>root.render(createElement(Manager,{client:sample as unknown as typeof client,Form:()=>null})));
  const press=async(selector:string)=>{
    const control=target.querySelector<HTMLButtonElement>(selector);
    assert.ok(control,selector);
    await act(async()=>control.click());
  };
  assert.equal(target.querySelectorAll('aside button[title^="测试配置"]').length,30);
  await press('aside button[aria-label="下一页"]');
  await press('aside button[title^="测试配置 30 "]');
  await click('设备列表102 条记录');
  const detail=target.querySelector('main')!;
  assert.equal([...detail.querySelectorAll('button')].filter(b=>b.textContent?.startsWith('Phone ')).length,20);
  await press('section main button[aria-label="下一页"]');
  await click('Phone 20');
  await click('设备列表');
  assert.match(target.querySelector('main')!.textContent!,/Phone 20/);
  const field=target.querySelector<HTMLInputElement>('input[aria-label="查找字段或值"]')!;
  await act(async()=>{
    Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value')!.set!.call(field,'Phone 101');
    field.dispatchEvent(new w.Event('input',{bubbles:true}));
  });
  assert.equal(target.querySelector('main')!.textContent!.split('Phone 101').length,2);
  assert.doesNotMatch(target.querySelector('main')!.textContent!,/Phone 20/);
  await click('Phone 1012 个字段');
  await click('查看 JSON');
  assert.equal(JSON.parse(target.querySelector('main pre')!.textContent!).display.width,1080);
  await click('设备列表');
  assert.equal(target.querySelector<HTMLInputElement>('section main input[type=search]')!.value,'Phone 101');
  await click('配置列表');
  await click('待处理');
  assert.equal(target.querySelectorAll('aside button[title^="测试配置"]').length,0);
  assert.match(target.querySelector('aside')!.textContent!,/同步失败/);
  await act(async()=>root.render(null));
  assert.ok(stream?.aborted);
});
import { diffJson, threeWayMerge } from '../src/pages/marketplace/shared-configs/diff.ts';
import { exportJson, sourceUrl, suggestNextVersion, validateImportJson } from '../src/pages/marketplace/shared-configs/model.ts';

test('diff distinguishes removed, changed and added values including null', () => {
  assert.deepEqual(diffJson({ rows: [{ old: null, n: 0 }] }, { rows: [{ n: false }, null] }), [
    { path: 'rows[0].old', type: 'removed', before: null, after: undefined },
    { path: 'rows[0].n', type: 'changed', before: 0, after: false },
    { path: 'rows[1]', type: 'added', before: undefined, after: null },
  ]);
  assert.deepEqual(diffJson({ x: 1, y: 2 }, { y: 2, x: 1 }), []);
  assert.deepEqual(diffJson(null, []), [{ path: '$', type: 'changed', before: null, after: [] }]);
});

test('merge combines independent nested edits, equal changes and deletions', () => {
  const base = { rows: [{ a: 1, b: 1 }], gone: true };
  const local = { rows: [{ a: 2, b: 1 }], same: null, extra: { x: 1 } };
  const remote = { rows: [{ a: 1, b: 2 }], gone: true, same: null, extra: { y: 2 } };
  assert.deepEqual(threeWayMerge(base, local, remote), {
    merged: { rows: [{ a: 2, b: 2 }], same: null, extra: { x: 1, y: 2 } }, conflicts: [],
  });
});

test('merge resolves independent choices including literal dots and deletion versus edit', () => {
  const base = { a: { b: 0 }, 'a.b': 0, removed: true };
  const local = { a: { b: 1 }, 'a.b': 1 };
  const remote = { a: { b: 2 }, 'a.b': 2, removed: false };
  assert.deepEqual(threeWayMerge(base, local, remote).conflicts, [
    { path: 'a.b', base: 0, local: 1, remote: 2 },
    { path: '["a.b"]', base: 0, local: 1, remote: 2 },
    { path: 'removed', base: true, local: undefined, remote: false },
  ]);
  assert.deepEqual(threeWayMerge(base, local, remote, {
    'a.b': 'remote', '["a.b"]': { manual: null }, removed: 'local',
  }), { merged: { a: { b: 2 }, 'a.b': null }, conflicts: [] });
});

test('merge preserves own special keys and does not treat inherited properties as choices', () => {
  const local = validateImportJson('{"__proto__":1,"constructor":2}');
  const remote = validateImportJson('{"__proto__":2,"constructor":3}');
  const result = threeWayMerge({}, local, remote);
  assert.equal(result.conflicts.length, 2);
  assert.deepEqual(result.merged, local);
});

test('array length conflicts do not silently apply changes to shifted indexes', () => {
  const base = { rows: [1, 2] }, local = { rows: [2] }, remote = { rows: [3, 2] };
  assert.deepEqual(threeWayMerge(base, local, remote).conflicts.map(c => c.path), ['rows']);
  assert.deepEqual(threeWayMerge(base, local, remote, { rows: 'remote' }).merged, remote);
});

test('version suggestions increment patch without carrying prerelease or build metadata', () => {
  for (const version of [undefined, null, '', '1.2', '01.2.3', '1.0.0-01', 'invalid'])
    assert.equal(suggestNextVersion(version), '1.0.0');
  assert.equal(suggestNextVersion('1.0.0'), '1.0.1');
  assert.equal(suggestNextVersion(' 0.3.9-rc.2+build.5 '), '0.3.10');
  assert.equal(suggestNextVersion('1.2.9007199254740992'), '1.2.9007199254740993');
  assert.equal(suggestNextVersion('1.2.18446744073709551615'), '1.3.0');
});

test('JSON export round-trips object content and import rejects invalid roots and overflow', () => {
  const value = { 标签: ['a', null, { n: 1 }] };
  assert.deepEqual(validateImportJson(exportJson(value)), value);
  for (const raw of ['', '{', '[]', 'null', '"a"', 'true', '2', '{"n":1e999}'])
    assert.throws(() => validateImportJson(raw));
});

test('source validation follows market URL restrictions', () => {
  assert.equal(sourceUrl(' http://localhost:8080/market/// '), 'http://localhost:8080/market');
  assert.equal(sourceUrl('https://example.org/'), 'https://example.org');
  for (const raw of ['file:///x', 'https:example.org', 'http://', 'http://user:pass@example.org',
    'https://example.org/?', 'https://example.org/#', 'http://example.org/a b', 'http://example.org/@',
    'http://example.org/\\x', 'http://example.org/' + '测'.repeat(680)])
    assert.throws(() => sourceUrl(raw));
});
