import test from 'node:test';
import assert from 'node:assert/strict';
import { linkedNavigation, parseFeatureLink } from '../src/plugins/feature-links.ts';
import type { NavigationAccess, PluginDirectoryAccess, RevealRequest } from '../src/plugin-sdk/index.ts';
import { scanInstalledControls } from '../src/app/scan-installed-controls.ts';
import { JSDOM } from 'jsdom';
import { consumeFeatureAddress, installFeatureAddresses } from '../src/app/feature-address.ts';

const target = { pluginId: 'demo.helper', locationId: 'feature:demo.run:other:控件' };
test('链接只编码提供者和不透明入口，不能替换目标、注入命令或绕过目录', async () => {
  const scope = new AbortController();
  const calls: RevealRequest[] = [];
  const nav = linkedNavigation({
    reveal: async (request: RevealRequest) => { calls.push(request); return {ok:false,code:'permission_denied'}; },
  } as NavigationAccess, {
    list: async () => [{ pluginId:target.pluginId, locations:[{ ...target, title:'PRIVATE' }] }],
  } as unknown as PluginDirectoryAccess, scope.signal);
  assert.equal(nav.featureLinks,1);
  assert.equal(await nav.createLink!({...target,locationId:'not-visible'}),null);
  const url = await nav.createLink!(target);
  assert.ok(url);
  assert.equal(await nav.createLink!(target),url);
  assert.deepEqual(parseFeatureLink(url),target);
  for (const bad of [url+'?command=x',url+'#',url+'/','javascript:alert(1)',url.replace('/v1/','/v2/'),
    'deviceforge://feature/v1/AAAA',url+' '.repeat(5000)]) {
    assert.equal((await nav.revealLink!(bad)).code,'invalid_link');
  }
  assert.equal(calls.length,0);
  assert.equal((await nav.revealLink!(url, {pluginId:'attack',locationId:'other',animation:'shake'} as RevealRequest)).code,
    'permission_denied');
  assert.deepEqual(calls,[{...target,highlight:true,animation:'shake'}]);
  scope.abort();
  await assert.rejects(nav.createLink!(target), {name:'AbortError'});
  assert.equal((await nav.revealLink!(url)).code,'cancelled');
  assert.equal(calls.length,1);
});

const origin = 'http://localhost';
test('浏览器分享地址按启动就绪信号解析，保留基址，关闭工作区后不再消费', async t => {
  const dom = new JSDOM('',{url:origin+'/work/'});
  t.after(()=>dom.window.close());
  const win = dom.window as unknown as Window;
  const nav = linkedNavigation({} as NavigationAccess, {
    list: async () => [{pluginId:target.pluginId, locations:[target]}],
  } as unknown as PluginDirectoryAccess, new AbortController().signal);
  const link = await nav.createLink!(target);
  assert.ok(link);
  win.history.replaceState(null,'','#'+link);
  const initial = consumeFeatureAddress(win);
  assert.equal(initial, link);
  assert.equal(win.location.href,origin+'/work/');
  const owner = new AbortController(), calls: string[] = [];
  let complete!: () => void;
  const ready = new Promise<void>(resolve=>{ complete=resolve; });
  installFeatureAddresses(win, initial, ready, async (id,loc) => {
    calls.push(id+':'+loc);
    return {ok:true,code:'revealed'};
  },owner.signal,()=>assert.fail('unexpected failure'));
  assert.equal(calls.length,0);
  complete();
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual(calls,[target.pluginId+':'+target.locationId]);
  owner.abort();
  win.location.hash=link;
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(calls.length,1);
  assert.equal(win.location.hash,'#'+link);
});

const entry = origin + '/api/v2/plugin-installations/browser/demo/revisions/'+'a'.repeat(64)+'/assets/ui/main.js';
test('构建索引与旧包静态扫描合并，拒绝敏感名称、越权声明与不可信 URL', async () => {
  const requests: string[] = [];
  const body = {version:1,controls:[
    {id:'form.open',title:'打开',type:'button',keywords:['加载','secret'],publicAnchor:true,
      pluginId:'other',pageId:'hidden',present:'run'},
    {title:'保存',type:'button',keywords:['存储']},
    {title:'新建',type:'button',permission:'admin'},
    {type:'input',title:'密码'}, {title:'example@local',type:'input'},
    {id:'../bad',title:'路径',type:'button'}, {title:'正文',type:'log'},
  ]};
  const request: typeof fetch = async (url, options) => {
    assert.equal(options?.redirect,'error');
    assert.equal(options?.mode,'same-origin');
    requests.push(String(url));
    return url === entry ? new Response('jsx("button",{children:"保存"});jsx("button",{children:"提交"})',
      {headers:{'Content-Type':'text/javascript'}}) : Response.json(body);
  };
  const controls = await scanInstalledControls(entry,origin,request,true);
  assert.deepEqual(requests,[entry.replace('main.js','feature-index.json'),entry]);
  assert.deepEqual(controls.map(i=>i.title),['打开','保存','提交']);
  assert.deepEqual(controls[0],{id:'form.open',title:'打开',type:'button',keywords:['加载']});
  assert.deepEqual(controls[1]?.keywords,['存储']);
  assert.deepEqual(await scanInstalledControls(entry,'https://invalid',request,true),[]);
  assert.equal(requests.length,2);
  for (const bad of [Response.json({...body,version:99}), Response.json(body,{headers:{'content-length':'800000'}}),
    new Response('{',{headers:{'Content-Type':'application/json'}}),new Response('missing',{status:404})]) {
    const fallback = await scanInstalledControls(entry,origin,(url,opt)=>url===entry?request(url,opt):Promise.resolve(bad),true);
    assert.deepEqual(fallback.map(i=>i.title),['保存','提交']);
  }
});
