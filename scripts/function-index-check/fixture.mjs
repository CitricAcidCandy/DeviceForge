import './install.mjs';
import { createPluginManager } from '../../frontend/src/plugins/manager.ts';
import createTasks from '../../frontend/plugins/tasks/src/index.ts';
import tasks from '../../frontend/plugins/tasks/manifest.json';
import db from '../../../DeviceForge_plugin/DBPilot/frontend/dist/entry.js';
import manifest from '../../../DeviceForge_plugin/DBPilot/manifest.json';
import { ServerServices } from '../../../DeviceForge_plugin/DBPilot/frontend/src/generated/contracts.ts';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const assert = (value, message) => { if (!value) throw Error(message); };
const reply = data => ({ data, logId: null });
const startupCalls = [], violations = [];
let observing = false;
const outputs = {
  capabilities: {
    interface_version: '1', host_adapter: 'protocol4', credential_public_key: null,
    databases: ['sqlite', 'mysql', 'mariadb', 'postgresql', 'cockroachdb', 'sqlserver']
      .map(engine => ({ engine, implemented: false })),
    implemented_operations: [], limits: { default_page_rows: 100, max_page_rows: 100, max_result_bytes: 65536 },
  },
  connection_list: { connections: [], has_more: false },
  workspace_read: { workspace_id: 'personal', revision: null, value: { tabs: [], active_tab_id: null } },
};
// Restore through DBPilot's normal startup contract, never through UI actions or a live connection.
function restoreFixture(withTab) {
  const connection_id = crypto.randomUUID(), id = crypto.randomUUID();
  outputs.connection_list.connections = [{ connection_id, engine: 'sqlite', name: '探针连接',
    location: '探针路径', read_only: true, credential_configured: false, revision: 'mock' }];
  outputs.catalog_list = { objects: [{ schema: '', name: '探针数据库', kind: 'database', is_current: true }], has_more: false };
  if (withTab) outputs.workspace_read = { workspace_id: 'personal', revision: 'mock', value: {
    active_tab_id: id, tabs: [{ id, connection_id, title: '探针页签', sql: '-- 探针草稿' }],
  } };
}
function blocked() {
  violations.push('unexpected request');
  throw Error('拒绝非夹具请求');
}
const inventory = {
  '/api/v2/plugin-installations': [{ id: manifest.id, version: manifest.version, name: manifest.name,
    enabled: true, status: 'enabled', components: manifest.components.map(({ id, kind }) => ({ id, kind })) }],
  '/api/v2/plugin-packages/browser': [{ id: db.id, version: db.version }],
  '/api/v2/plugin-packages/server': [], '/api/v2/plugins': [],
};
const host = {
  apiVersion: 2, signal: new AbortController().signal, onDispose: fn => fn,
  listOperations: async () => reply([]), subscribeOperations: () => () => {},
  submit: blocked, getJob: blocked, cancelJob: blocked,
  transport: { async request({ method, path }) {
    if (method === 'GET' && Object.hasOwn(inventory, path)) return reply(inventory[path]);
    return blocked();
  } },
  taskHistory: { async list() {
    if (observing) return blocked();
    startupCalls.push('taskHistory.list');
    return reply([]);
  } },
  services: { server: {
    async list() {
      if (observing) return blocked();
      return reply(ServerServices.map(({ service, operation, providerId, contract }) => ({
        service, operation, provider: { id: providerId, version: manifest.version, generation: 'mock' },
        available: true, reason: null,
        contract: { inputSchema: contract.input_schema, outputSchema: contract.output_schema },
      })));
    },
    async submit({ id }, input, signal, generation) {
      signal.throwIfAborted();
      const name = id.split('.').at(-1);
      const diagnostic = name === 'diagnostics' && input.action === 'record';
      if (name === 'catalog_list' && (input.level !== 'databases' ||
        input.connection_id !== outputs.connection_list.connections[0]?.connection_id)) return blocked();
      if (observing || id !== 'data_manager.server.' + name ||
          (!diagnostic && (generation !== 'mock' || !Object.hasOwn(outputs, name)))) return blocked();
      startupCalls.push(name);
      return reply({ id: crypto.randomUUID(), operation: 'plugin.' + id, status: 'succeeded',
        result: diagnostic ? {} : structuredClone(outputs[name]), error: null });
    },
  } },
};

const privacy = {
  id: 'index_privacy', version: '1.0.0', apiVersion: 2, panels: [],
  featureIndex: [{ id: 'pin', title: '固定位置', type: 'button', viewId: 'index_privacy.page', publicAnchor: true }],
  activate(context) {
    context.ui.register({ pages: [{ id: 'index_privacy.page', title: '隐私验收', route: '/index-privacy',
      mount(root) {
        root.innerHTML = '<button data-df-control-id="pin">固定位置</button>' +
          '<input aria-label="筛选" value="探针甲"><input type="password" aria-label="探针乙">' +
          '<textarea aria-label="说明">探针丙</textarea><div data-df-search="off"><button>探针丁</button></div>' +
          '<div role="log"><button>探针戊</button></div><table><tbody><tr><td><button>探针己</button></td></tr></tbody></table>' +
          '<button data-df-public="true">无显式编号</button>' +
          '<div><button>普通背景</button></div><div class="bg-card"><button>卡片背景</button></div>';
        return () => root.replaceChildren();
      } }] });
  },
};

// Output only reviewed UI captions. Never echo new DOM text, drafts, names or paths.
const captions = new Set([
  '新建表', '任务0', '保存工作区', '刷新对象', '搜索连接及展开数据库中的对象', '工作标签',
  '对象树', '新建查询标签', '连接管理', '刷新连接', '添加第一个数据库', '新建连接',
  '编辑连接', '删除连接', '筛选连接', '连接', '关闭', 'SQL 执行设置',
  '运行全部', '查询使用的连接', '查询使用的数据库', '事务', '任务与日志', '按操作名、任务 ID 或日志 ID 查询',
  '刷新', '状态筛选', '全部', '进行中', '成功', '失败',
  '已取消', '切换时间排序', '还没有任务记录', '固定位置', '筛选', '说明',
  '无显式编号', '普通背景', '卡片背景',
]);
const safeTitle = title => captions.has(title) ? title : '[未审核标题]';

function label(el) {
  const aria = el.getAttribute('aria-label');
  if (aria === '关闭 探针页签') return '关闭';
  if (aria === '编辑连接 探针连接' || aria === '删除连接 探针连接') return el.title;
  if (aria) return aria.trim();
  if (el.matches('select') && el.closest('label')) return el.closest('label').firstChild.textContent.trim();
  const text = el.textContent.trim();
  return text.match(/^(全部|进行中|成功|失败|已取消)\s*0$/)?.[1] ?? (text || el.title).trim();
}
async function verify(manager, reader, pluginId, root, scenario) {
  const directory = await reader.plugins.list();
  const locations = directory.find(p => p.pluginId === pluginId)?.locations ?? [];
  const inspection = await manager.inspectApplication(pluginId);
  const index = inspection?.function_index;
  assert(index && reader.plugins.featureIndex === 1, '未取得宿主功能目录');
  assert(!JSON.stringify([directory, inspection]).includes('探针'), '隐私样本泄露');
  assert(index.items.length === locations.length && index.items.every(item =>
    item.providerPluginId === pluginId && locations.some(l => l.locationId === item.locationId)), '诊断与目录不一致');
  const controls = [...root.querySelectorAll('button,input,select,textarea,[role=button],[role=tab]')];
  const actions = locations.filter(l => l.source === 'automatic' || l.source === 'static');
  const report = { pluginId, scenario, viewId: root.dataset.deviceforgeWorkspaceView, dom: controls.length,
    locations: locations.length, counts: index.counts, excluded: index.excluded, merged: index.merged.length,
    indexedTitles: actions.map(l => safeTitle(l.title)), revealedTitles: [],
    precise: actions.filter(l => l.mounted && l.precise && l.available).length,
    matched: 0, attempted: 0, revealed: 0, limited: {}, alerts: root.querySelectorAll('[role=alert]').length };
  const limit = reason => { report.limited[reason] = (report.limited[reason] ?? 0) + 1; };
  const required = scenario === 'restored' ? '运行全部' : pluginId === db.id ? '刷新连接' : '刷新';
  for (const el of controls) {
    const title = label(el);
    const matches = actions.filter(l => l.title === title);
    if (!matches.length) { limit('unmatched'); continue; }
    if (matches.length !== 1 || controls.filter(c => label(c) === title).length !== 1) { limit('ambiguous'); continue; }
    report.matched++;
    const [item] = matches;
    if (!item.available || !item.precise || !item.mounted || !el.checkVisibility()) {
      limit(item.reason || 'not_visible_or_imprecise'); continue;
    }
    report.attempted++;
    const signal = AbortSignal.timeout(1300);
    const result = await reader.navigation.reveal({ pluginId, locationId: item.locationId, signal });
    if (!result.ok || result.locationId !== item.locationId) { limit(result.code); continue; }
    const overlay = document.querySelector('[data-deviceforge-reveal]');
    const rect = el.getBoundingClientRect();
    if (!overlay || !['left','top','width','height'].every(key =>
      Math.abs(parseFloat(overlay.style[key]) - rect[key]) < 1)) {
      limit('wrong_target'); continue;
    }
    report.revealed++;
    report.revealedTitles.push(safeTitle(item.title));
    if (title === required) {
      const debug = await manager.revealApplication(pluginId, item.locationId, AbortSignal.timeout(1300));
      report.diagnosticReveal = debug.ok && debug.locationId === item.locationId;
    }
  }
  if (pluginId === privacy.id) {
    const pin = actions.filter(l => l.title === '固定位置');
    report.privacy = pin.length === 1 && pin[0].source === 'static' && pin[0].anchorId === 'pin' &&
      actions.some(l => l.title === '无显式编号' && !l.anchorId);
    report.backgroundComparison = {
      plain: actions.some(l => l.title === '普通背景'),
      bgCard: actions.some(l => l.title === '卡片背景'),
    };
    report.passed = report.privacy && report.backgroundComparison.plain && report.backgroundComparison.bgCard && report.revealed > 0;
  } else {
    report.passed = report.revealedTitles.includes(required) && report.diagnosticReveal && !report.alerts;
    if (scenario === 'restored') {
      report.tabRestored = !!root.querySelector('.cm-content')?.textContent.includes('探针草稿');
      report.connectionSelected = [...root.querySelectorAll('select')].some(el =>
        el.value === outputs.connection_list.connections[0].connection_id);
      report.passed &&= report.tabRestored && report.connectionSelected;
    }
  }
  report.passed &&= report.attempted === report.revealed && !report.indexedTitles.includes('[未审核标题]');
  return report;
}

export async function check() {
  const manager = createPluginManager({ host, panelTarget: () => null });
  const ui = manager.extensions.uiAccess(host);
  let reader;
  async function load(plugin) {
    manager.register({ id: plugin.id, trusted: true, plugin });
    await manager.load(plugin.id);
  }
  const reports = [];
  try {
    await load({ id: 'index_reader', apiVersion: 2, version: '1.0.0', panels: [],
      activate(context) { reader = context; } });
    assert(db.version === manifest.version, 'DBPilot dist 与清单版本不同');
    for (const event of ['click','input','change','submit','keydown','pointerdown'])
      document.addEventListener(event, () => { if (observing) violations.push(event); }, true);
    for (const [plugin, suffix, scenario] of [
      [db, '.workbench', 'empty'], [db, '.workbench', 'connections'], [db, '.workbench', 'restored'],
      [createTasks({ id: tasks.id, version: tasks.version }), '.list', 'tasks'], [privacy, '.page', 'privacy'],
    ]) {
      if (scenario === 'restored' || scenario === 'connections') restoreFixture(scenario === 'restored');
      const pluginId = plugin.id, viewId = pluginId + suffix;
      await load(plugin);
      const instanceId = plugin.id === tasks.id ? viewId + '.main' : 'host.' + plugin.id;
      if (!ui.snapshot().instances.some(i => i.instanceId === instanceId))
        ui.open({ instanceId, workspaceId: 'host.workspace', provider: { pluginId, viewId } });
      const target = document.querySelector('main');
      const release = await ui.mount(instanceId, target, host.signal);
      const root = target.firstElementChild;
      assert(root?.dataset.deviceforgePlugin === pluginId && root.dataset.deviceforgeWorkspaceView === viewId, '未挂载到宿主容器');
      const until = performance.now() + 5000;
      while (performance.now() < until && (!root.querySelector('button') ||
        (plugin === db && scenario !== 'restored' && !root.querySelector('button[aria-label="刷新连接"]:enabled')) ||
        (scenario === 'restored' && !root.querySelector('.cm-content')) ||
        (plugin.id === tasks.id && !startupCalls.includes('taskHistory.list')))) await delay(50);
      await delay(250); // 等待启动诊断和 DOM 索引的批量更新。
      observing = true;
      reports.push(await verify(manager, reader, pluginId, root, scenario));
      await delay(100);
      observing = false;
      await release();
      assert(!root.isConnected, '卸载后容器仍存在');
      await manager.unregister(pluginId);
    }
  } finally { await manager.dispose(); }
  const dbReports = reports.filter(r => r.pluginId === db.id);
  const unique = key => [...new Set(dbReports.flatMap(r => r[key]))];
  const dbUnique = { indexedTitles: unique('indexedTitles'), revealedTitles: unique('revealedTitles') };
  return { reports, dbUnique, startupCalls, violations, passed: !violations.length && reports.every(r => r.passed) &&
    Object.keys(outputs).every(k => startupCalls.includes(k)) && startupCalls.includes('taskHistory.list') };
}
