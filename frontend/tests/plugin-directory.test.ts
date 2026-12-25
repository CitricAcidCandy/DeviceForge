import assert from 'node:assert/strict';
import test from 'node:test';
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
