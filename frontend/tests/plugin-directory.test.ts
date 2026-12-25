import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import type { HostContext } from '../src/plugin-sdk/index.ts';
import { createPluginDirectory } from '../src/plugins/plugin-directory.ts';
import { createControlRegistry } from '../src/plugins/control-registry.ts';

function fixture() {
  const lifetime = new AbortController();
  const listeners = new Set<() => void>();
  function subscribe(listener: () => void) {
    const wrapper = () => listener();
    listeners.add(wrapper);
    return () => { listeners.delete(wrapper); };
  }
  const owner = { pluginId: 'demo', generation: 3 };
  const page = { ...owner, id: 'demo.home', title: '主页', route: '/demo', workspaceId: null,
    navigation: { group: '工具', icon: 'home', hidden: false } };
  const point = { id: 'tools.menu', version: '1' };
  const surface = { id: 'viewer.toolbar', version: '1' };
  const entry = { id: 'demo.run', title: '运行', provider: owner, surface, state: 'active', reason: null,
    data: { token: 'PRIVATE', title: 'PRIVATE' }, when: [{ path: 'PRIVATE' }] };
  const mounted = { id: entry.id, state: 'unavailable', reason: 'condition_false' };
  const runtime = [{ id: 'demo', version: '2', generation: 3, state: 'loaded' as const,
    panels: [{ id: 'demo.panel', title: '控制', mounted: true, target: 'PRIVATE' }] }];
  const browser = {
    snapshotVersion: 1, runtime,
    bundled: [{ id: 'official', title: '随附', phase: 'disabled', version: '1', error: 'PRIVATE' }],
    packages: { known: true, entries: [{ id: 'demo', version: '1', entry_path: 'PRIVATE' }] },
    installations: { known: true, entries: [{ id: 'suite', version: '4', name: '套件', enabled: true,
      revision: 'rev', status: 'enabled', components: [{ kind: 'browser', id: 'demo', version: '2' }],
      description: 'token=PRIVATE', failure: { reason: 'PRIVATE' } }] },
    clients: [{ id: 'suite', revision: 'old', phase: 'failed', message: 'PRIVATE' }],
  };
  const backend = new Map<string, unknown>([
    ['/api/v2/plugin-packages/server', [{ id: 'offline', version: '2', entry_path: 'PRIVATE' }]],
    ['/api/v2/plugins', [{ id: 'backend', state: 'loaded', version: '7', metadata: { name: '服务', summary: '后台' },
      operations: ['PRIVATE'] }]],
  ]);
  const context = {
    signal: lifetime.signal,
    services: { async call() { return { data: browser }; } },
    transport: { async request({ path }: { path: string }) {
      if (!backend.has(path)) throw Error('PRIVATE');
      return { data: backend.get(path) };
    } },
    ui: { catalog: () => ({ pages: [page], workspaces: [{ ...page, id: 'demo.workspace' }],
      views: [{ ...page, id: 'demo.view' }] }), subscribe },
    extensions: {
      subscribeEvent: (_name: string, listener: () => void) => subscribe(listener),
      catalog: () => ({ modules: [{ ...owner, id: 'demo.old', title: '旧模块', route: 'old' }],
        components: [{ ...page, id: 'demo.button', slot: 'toolbar' }] }),
      points: { subscribe, catalog: () => ({ definitions: [{ ...point, title: '工具' }],
        contributions: [{ ...entry, point, mode: 'append', selected: false }] }) },
      surfaces: { subscribe, catalog: () => ({
        definitions: [{ ...surface, title: '工具栏', available: true,
          requirements: [{ kind: 'permission', id: 'read', description: 'PRIVATE' }] }],
        contributions: [entry], presentations: [{ surface, entries: [mounted] }],
      }) },
    },
  } as unknown as HostContext;
  return { lifetime, listeners, context, browser, backend, runtime, page, mounted };
}

test('单一外部视图的冷索引和挂载态继承设备上下文，跨代实例不参与，切换设备即时阻断', async t => {
  const { context, lifetime, page } = fixture();
  t.after(() => lifetime.abort());
  const registry = createControlRegistry();
  const reference = { providerId:'bridge', generation:'3', localId:'PRIVATE' };
  let selection: typeof reference | null = null;
  const provider = { pluginId:'demo', viewId:'demo.apps' };
  const mounted = { pluginId:'workspace', workspaceId:'workspace.main', provider, providerGeneration:3,
    state:'ready', target:{ kind:'device', reference:selection as typeof reference | null } };
  const instances = [{ ...mounted, providerGeneration:2 }];
  const host = { ...context, extensions:undefined, devices: { snapshot: () => ({ selection, selected:selection && { reference:selection } }) },
    ui:{ catalog:()=>({ pages:[{ ...page, id:'workspace.home', pluginId:'workspace', workspaceId:'workspace.main' }],
      views:[{ ...page, id:'demo.apps', provides:['device.example'] }], workspaces:[] }), snapshot:()=>({ instances }) } } as unknown as HostContext;
  const signal = lifetime.signal;
  registry.register('demo',3,signal,f=>f,{ id:'caption', title:'应用名称', type:'text', publicAnchor:true,
    pageId:'workspace.home', requirements:['device:selected'] });
  registry.index.start('demo',3,signal);
  registry.index.indexPackage('demo',3,{staticControls:[{ id:'static.read', title:'读取应用列表', type:'button' }]});
  const { resolve, plugins } = createPluginDirectory(host,undefined,undefined,registry);
  const read = async () => (await resolve('demo')).find(item=>item.indexed)!;
  const cold = await read();
  assert.equal(cold.location.reason,'missing_context');
  assert.equal(cold.parent?.locationId,'view:demo.apps');
  assert.deepEqual(cold.location.requirements,['device:selected']);
  assert.equal(cold.pageOwner,'workspace');
  assert.equal(cold.location.autoExpand,false);
  instances.push(mounted);
  selection = reference;
  assert.equal((await read()).location.reason,'missing_context');
  mounted.target.reference = reference;
  const live = await read();
  assert.equal(live.location.available,true);
  assert.equal(live.contextBlock?.(),undefined);
  assert.doesNotMatch(JSON.stringify(await plugins.list()),/PRIVATE/);
  selection = { ...reference, generation:'4' };
  mounted.target.reference = selection;
  assert.equal(live.contextBlock?.(),'missing_context');
  assert.equal(live.missingTarget?.(),'missing_context');
  assert.equal((await read()).location.available,true);
});

test('非设备外部视图不继承其他控件的选机门槛，已就绪实例只用于解析宿主页', async t => {
  const { context, page, lifetime } = fixture();
  t.after(() => lifetime.abort());
  const registry = createControlRegistry();
  const { signal } = lifetime;
  const external = { ...page, id:'owner.home', pluginId:'owner', workspaceId:'owner.main' };
  const view = { ...page, id:'demo.tools', provides:['tools.actions'] };
  const instance = { ...external, provider:{ pluginId:'demo', viewId:view.id }, state:'ready',
    providerGeneration:3, target:{ kind:'document', reference:null } };
  let ready = false;
  const host = { ...context, extensions:undefined, ui:{ catalog:()=>({pages:[external],views:[view],workspaces:[]}),
    snapshot:()=>({instances:ready ? [instance] : []}) } } as unknown as HostContext;
  registry.register('demo',3,signal,f=>f,{ id:'extra', title:'发送到设备', type:'button', publicAnchor:true,
    pageId:external.id, requirements:['device:selected'] });
  registry.index.start('demo',3,signal);
  registry.index.indexPackage('demo',3,{staticControls:[{id:'static.open', title:'打开文档', type:'button'}]});
  const { resolve } = createPluginDirectory(host,undefined,undefined,registry);
  for (ready of [false,true]) {
    const items = await resolve('demo');
    const entry = items.find(item=>item.indexed)!;
    assert.equal(items.find(item=>item.control)?.location.reason,'missing_context');
    assert.equal(entry.location.reason,ready ? null : 'not_mounted');
    assert.equal(entry.contextBlock,undefined);
    assert.equal(entry.route,ready ? external.route : undefined);
    assert.deepEqual(entry.location.requirements,[]);
  }
});

test('同页条件分支缺失与未挂载区分；唯一可见禁用按钮可指示，重复按钮不可', async t => {
  const { context, page, lifetime } = fixture();
  const { window } = new JSDOM('<main></main>');
  t.after(() => { lifetime.abort(); window.close(); });
  const registry = createControlRegistry();
  const host = { ...context, extensions:undefined, ui:{ catalog:()=>({pages:[page], views:[], workspaces:[]}) } } as unknown as HostContext;
  registry.index.start('demo',3,lifetime.signal);
  registry.index.indexPackage('demo',3,{staticControls:[{id:'static.field', title:'账号 UID', type:'input'},
    {id:'static.refresh', title:'刷新连接', type:'button'}]});
  const { resolve } = createPluginDirectory(host,undefined,undefined,registry);
  const read = async (type:string) => (await resolve('demo')).find(item=>item.indexed?.type === type)!;
  const field = await read('input');
  assert.equal(field.missingTarget?.(),undefined);
  assert.ok(field.location.keywords?.includes('账号UID'));
  const root = window.document.querySelector('main')!;
  const mount = new AbortController();
  root.innerHTML = '<button disabled aria-label="刷新连接"></button>';
  const button = root.querySelector('button')!;
  button.getClientRects = () => [button.getBoundingClientRect()] as unknown as DOMRectList;
  button.getBoundingClientRect = () => new window.DOMRect(0,0,32,32);
  registry.index.observe(root,'demo',3,'page:demo.home',mount.signal);
  assert.equal(field.missingTarget?.(),'manual_required');
  assert.equal((await read('button')).location.available,true);
  assert.ok(button.disabled);
  mount.abort();
  assert.equal(field.missingTarget?.(),undefined);
  root.append(button.cloneNode(true));
  registry.index.observe(root,'demo',3,'view:demo.home',lifetime.signal);
  const duplicate = await read('button');
  assert.equal(duplicate.indexed?.nodes.size,2);
  assert.equal(duplicate.location.reason,'disabled');
  assert.equal(duplicate.location.precise,false);
});

test('零适配：已有贡献与后端操作自动关联，只接受当前所有者的公开来源，撤回和手动声明不重复', async () => {
  const { context, lifetime, backend } = fixture();
  const registry = createControlRegistry();
  const signal = lifetime.signal;
  const owner = { pluginId: 'demo', generation: 3 };
  const ref = { id: 'demo.labels', version: '1' };
  const contribution = { id: 'old.label', point: ref, provider: { pluginId: 'legacy', generation: 2 },
    mode: 'append', state: 'active', data: { token: 'PRIVATE' } };
  const definition = { ...ref, provider: owner, title: '名称' };
  const points = { catalog: () => ({ definitions: [definition], contributions: [contribution] }) };
  const host = { ...context, extensions: { ...context.extensions, points } } as unknown as HostContext;
  const server = { id: 'backend', state: 'loaded', operations: ['plugin.backend.lookup'] };
  backend.set('/api/v2/plugins', [server]);
  const { plugins } = createPluginDirectory(host, undefined, undefined, registry);
  const anchor = registry.register('demo', 3, signal, f => f, {
    id: 'name', title: '名称', type: 'text', publicAnchor: true,
    sources: [{ kind: 'point', ...ref, title: '贡献名称' },
      { kind: 'operation', id: 'plugin.backend.lookup', title: '后端解析' }],
  });
  const links = async () => (await plugins.list()).flatMap(p => p.locations.filter(l => l.feature));
  const initial = await links();
  assert.deepEqual(initial.map(l => l.feature!.source).sort(), ['operation', 'point']);
  assert.equal(initial.find(l => l.pluginId === 'backend')?.feature?.targetLocationId, anchor.locationId);
  assert.doesNotMatch(JSON.stringify(initial), /PRIVATE/);
  const stop = registry.registerFeature('legacy', 2, signal, f => f, { id: 'manual', title: '精确名称',
    targets: [{ pluginId: 'demo', controlId: 'name' }] });
  assert.deepEqual((await links()).filter(l => l.pluginId === 'legacy').map(l => l.title), ['精确名称']);
  await stop();
  server.state = 'unloaded';
  ref.version = '2';
  assert.deepEqual(await links(), []);
  ref.version = '1';
  definition.provider = { ...owner, pluginId: 'someone_else' };
  assert.deepEqual(await links(), []);
  definition.provider = owner;
  assert.equal((await links()).length, 1);
  await anchor.dispose();
  assert.deepEqual(await links(), []);
});

test('功能目录按安装清单归属；禁用或尚未加载的目标不被自动激活', async () => {
  const { context, lifetime, browser } = fixture();
  const registry = createControlRegistry();
  browser.installations.entries[0]!.components.push({ id: 'backend', kind: 'server', version: '1' });
  registry.registerFeature('demo', 3, lifetime.signal, release => release, {
    id: 'labels', title: '显示名称', targets: [
      { pluginId: 'official', controlId: 'label' }, { pluginId: 'offline', controlId: 'label' },
    ],
  });
  const { plugins } = createPluginDirectory(context, undefined, undefined, registry);
  const items = await plugins.list();
  const links = items.find(p => p.pluginId === 'demo')!.locations.filter(l => l.feature);
  assert.deepEqual(links.map(l => l.reason), ['target_disabled', 'target_not_loaded']);
  assert.ok(links.every(l => !l.available && !l.feature?.targetLocationId));
  for (const id of ['suite', 'demo', 'backend']) {
    const item = items.find(p => p.pluginId === id)!;
    assert.equal(item.packageId, 'suite');
    assert.deepEqual(item.components, [{ kind: 'browser', pluginId: 'demo' }, { kind: 'server', pluginId: 'backend' }]);
  }
});

test('合并独立包、随附、发布组件、运行态及后端，仅公开展示数据', async () => {
  const { context, backend } = fixture();
  const { plugins } = createPluginDirectory(context);
  const list = await plugins.list();
  const byId = new Map(list.map(item => [item.pluginId, item]));
  assert.equal(list.length, 5);
  assert.equal(byId.get('official')?.enabled, false);
  assert.equal(byId.get('suite')?.status, 'enabled');
  assert.equal(byId.get('demo')?.name, '套件');
  assert.equal(byId.get('demo')?.packageId, 'suite');
  assert.deepEqual(byId.get('suite')?.components, [{ kind: 'browser', pluginId: 'demo' }]);
  assert.equal(byId.get('demo')?.version, '2');
  assert.equal(byId.get('demo')?.status, 'loaded');
  assert.equal(byId.get('backend')?.name, '服务');
  assert.equal(byId.get('offline')?.enabled, null);
  assert.doesNotMatch(JSON.stringify(list), /PRIVATE|generation|entryPath|entry_path/);
  backend.set('/api/v2/plugins', [{ id: 'backend', state: 'unloaded' }]);
  assert.equal((await plugins.list()).find(item => item.pluginId === 'backend')?.enabled, false);
  backend.clear();
  assert.ok((await plugins.list()).some(item => item.pluginId === 'demo'));
});

test('旧入口零适配、精确定位、当前挂载条件与隐藏页面', async () => {
  const { context, page, mounted } = fixture();
  const { resolve } = createPluginDirectory(context);
  const all = await resolve('demo');
  assert.deepEqual(all.map(item => item.locationId).sort(), [
    'page:demo.home', 'sidebar:demo.home', 'page:demo.old', 'sidebar:demo.old', 'point:demo.run',
    'surface:viewer.toolbar:demo.run', 'workspace:demo.workspace', 'view:demo.view',
    'component:demo.button', 'panel:demo.panel',
  ].sort());
  assert.equal(all.find(item => item.locationId === 'page:demo.old')?.route, '/plugin/demo/old');
  assert.equal(all.find(item => item.locationId === 'point:demo.run')?.surface, 'tools.menu');
  const id = 'surface:viewer.toolbar:demo.run';
  const [target] = await resolve('demo', id);
  assert.equal(target?.surface, 'viewer.toolbar');
  assert.equal(target?.location.reason, 'missing_context');
  assert.deepEqual(target?.location.requirements, ['permission:read']);
  mounted.state = 'active';
  assert.equal((await resolve('demo', id))[0]?.location.available, true);
  page.navigation.hidden = true;
  assert.deepEqual(await resolve('demo', 'sidebar:demo.home'), []);
  assert.equal((await resolve('demo', 'page:demo.home'))[0]?.route, '/demo');
  assert.deepEqual(await resolve('other', id), []);
});

test('运行时回调优先于旧管理快照，卸载后面板不复活', async () => {
  const { context, runtime } = fixture();
  let current = [{ ...runtime[0]!, generation: 4 }];
  const { resolve } = createPluginDirectory(context, () => current);
  const targets = await resolve('demo');
  assert.deepEqual(targets.map(item => item.generation), [4]);
  current = [];
  assert.deepEqual(await resolve('demo'), []);
});

test('发布停用或配置阻塞时，尚未撤销的旧入口不能误报可用', async () => {
  const { context, browser } = fixture();
  const { resolve } = createPluginDirectory(context);
  const release = browser.installations.entries[0]!;
  release.enabled = false;
  assert.equal((await resolve('demo', 'page:demo.home'))[0]?.location.reason, 'plugin_disabled');
  release.enabled = true;
  release.status = 'configuration_required';
  assert.equal((await resolve('demo', 'page:demo.home'))[0]?.location.reason, 'unavailable');
});

test('多入口候选不返回未授权的工作区面板，页面可导航不代表面板已获授权', async () => {
  const { context, page } = fixture();
  const surface = {id:'deviceforge_shell.workspace-panels',version:'1'};
  const entry = { id:'permission-test', provider:page, surface, title:'测试面板', state:'active',
    when:[{path:'/context/pageId',equals:page.id},{path:'/context/permissions/test',equals:true}] };
  Object.assign(context.extensions!.surfaces!, {catalog:()=>({
    definitions:[],contributions:[entry],presentations:[{surface, entries:[
      {id:entry.id, state:'unavailable',reason:'condition_false'},
    ]}],
  })});
  const { plugins, resolve } = createPluginDirectory(context);
  const id = 'surface:' + surface.id + ':' + entry.id;
  assert.equal((await resolve('demo',id))[0]?.location.reason,'permission_denied');
  assert.ok(!(await resolve('demo')).some(t => t.locationId === id));
  assert.ok(!(await plugins.list()).some(p => p.locations.some(l => l.locationId === id)));
});

test('画布命令的公开名称可搜，仅关联本插件、同代次、明确引用的命令', async () => {
  const { context, page } = fixture();
  const point = {id:'deviceforge_devices.canvas-tools', version:'1'};
  const command = { ...page, id:'demo.run', title:'检查画布' };
  Object.assign(context.extensions!, { catalog:()=>({commands:[
    {...command, generation:2, title:'过期'}, {...command, pluginId:'other', title:'其他插件'}, command,
  ]}) });
  Object.assign(context.extensions!.points!, {catalog:()=>({definitions:[],contributions:[
    {id:'canvas', point, provider:page, state:'active', data:{title:'检测', kind:'command', commandId:command.id}},
  ]})});
  const { resolve } = createPluginDirectory(context);
  assert.deepEqual((await resolve('demo','point:canvas'))[0]?.location.keywords, [command.id,command.title]);
});

test('冷启动按需读取安装目录，变更通知合并、可撤销并跟随宿主关闭', async () => {
  const { context, browser, backend, listeners, lifetime } = fixture();
  browser.installations.known = false;
  backend.set('/api/v2/plugin-installations', [{ id: 'fresh', enabled: false }]);
  const { plugins } = createPluginDirectory(context);
  assert.ok((await plugins.list()).some(item => item.pluginId === 'fresh'));
  let calls = 0;
  const release = plugins.subscribe(() => calls++);
  for (const notify of listeners) notify();
  await Promise.resolve();
  assert.equal(calls, 1);
  await release();
  assert.equal(listeners.size, 0);
  plugins.subscribe(() => calls++);
  for (const notify of listeners) notify();
  lifetime.abort();
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(listeners.size, 0);
  await assert.rejects(plugins.list(), { name: 'AbortError' });
});

test('扩展面优先采用同代的唯一工作区宿主，旧命名空间不能抢路由或公开标题', async t => {
  const { context, page, lifetime } = fixture();
  t.after(() => lifetime.abort());
  const host = { ...page, pluginId: 'workspace', workspaceId: 'work', route: '/work' };
  const legacy = { ...page, id: 'devices', pluginId: 'deviceforge_devices', route: '/devices' };
  const provider = { pluginId: 'viewer', generation: 5 };
  const active = { ...host, state: 'ready', provider: { ...provider, viewId: 'tools' }, providerGeneration: 5 };
  const instances = [{ ...active, providerGeneration: 4 }];
  const point = { id: 'deviceforge_device_views.custom', version: '1' };
  const entry = { id: 'tool', point, provider: page, state: 'active', data: { title: 'PRIVATE' } };
  Object.assign(context.ui!, { catalog: () => ({ pages: [host, legacy], views: [] }), snapshot: () => ({ instances }) });
  Object.assign(context.extensions!.points!, { catalog: () => ({
    definitions: [{ ...point, title: '工具', provider }], contributions: [entry],
  }) });
  const directory = createPluginDirectory(context);
  const read = async () => (await directory.resolve('demo', 'point:tool'))[0]!;
  assert.equal((await read()).route, undefined);
  instances.push(active);
  assert.equal((await read()).route, '/work');
  assert.equal((await read()).location.title, '工具');
  instances.push({ ...active, pluginId: legacy.pluginId, workspaceId: 'other' });
  Object.assign(legacy, { workspaceId: 'other' });
  assert.equal((await read()).route, undefined);
  instances.length = 0;
  point.id = 'deviceforge_device_views.canvas-tools';
  assert.equal((await read()).route, '/devices');
  assert.equal((await read()).location.reason, 'missing_context');
});
