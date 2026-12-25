import '../function-index-check/install.mjs';
import { createInstalledPackageImporter } from '../../frontend/src/app/installed-package-importer.ts';
import { createInstalledPackageLoader } from '../../frontend/src/plugins/package-loader.ts';
import { createPluginManager } from '../../frontend/src/plugins/manager.ts';
import { services } from './services.mjs';
import { slot, inspectStats, invalidLinks, noNavigation } from './evidence.mjs';

const targets = {
  sku_tool: ['配置管理', '飞书通知', '刷新 DBPilot 连接'],
  'data_manager.browser': ['刷新连接', '新建连接', '保存工作区', '刷新对象'],
};
const fields = { sku_tool: ['账号 UID', 'DBPilot 连接'], 'data_manager.browser': ['搜索连接及展开数据库中的对象'] };
const fieldHits = (items, title) => items.filter(l => ['input','select'].includes(l.controlType) &&
  (l.title === title || aliases(l).includes(title)));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const shell = 'cold_shell';
const main = document.querySelector('main');
const assert = (ok, msg) => { if (!ok) throw Error(msg); };
const cache = id => sessionStorage.getItem('deviceforge:controls:2:' + id);
const buttons = root => [...root.querySelectorAll('button')];
const caption = el => el.getAttribute('aria-label') || el.textContent.trim() || el.title;
const locatable = l => l.available && l.mounted && l.precise;
const byType = items => Object.fromEntries([...Map.groupBy(items, l => l.controlType || 'unknown')]
  .map(([type, rows]) => [type, rows.length]).sort());
const locations = (list, id) => list.find(p => p.pluginId === id)?.locations ?? [];
const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[\s_-]+/g, '');
const aliases = l => [...new Set([...(l.keywords ?? []), ...(l.aliases ?? [])])]
  .filter(s => typeof s === 'string' && normalize(s) && normalize(s) !== normalize(l.title)).sort();

// Only host-published terms count. No dependency on a particular search plugin or ranking.
function coverage(list, id, items) {
  const precise = items.filter(locatable);
  return { directory: locations(list, id).length, controls: items.length, byType: byType(items),
    mounted: items.filter(l => l.mounted).length, locatable: precise.length, locatableByType: byType(precise),
    withKeywords: items.filter(l => aliases(l).length).length };
}

async function signature(items) {
  // A remembered view/container is allowed to refine the route after first mount.
  const values = items.map(l => JSON.stringify([l.locationId, l.functionId, l.controlType, l.title, aliases(l)])).sort();
  const bytes = new TextEncoder().encode(JSON.stringify(values));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).join('.');
}

function exactHighlight(el) {
  const layer = document.querySelector('[data-deviceforge-reveal]');
  const rect = el.getBoundingClientRect();
  return !!layer && rect.width > 0 && rect.height > 0 && ['left','top','width','height']
    .every(k => Math.abs(parseFloat(layer.style[k]) - rect[k]) < 1);
}

window.checkCold = async (phase, links = {}) => {
  const cold = phase === 'cold', reload = phase === 'refresh', fresh = phase === 'fresh';
  if (fresh) assert(window.emptyAtOpen && !window.opener, '新标签页并非空会话');
  const replacement = phase === 'replacement', retired = phase === 'retired';
  const packages = COLD_PACKAGES.map(p => replacement ? { ...p, base: p.nextBase, revision: p.nextRevision } : p);
  const { host, startup, violations, install, mounting } = services(packages);
  const markers = new Set(['探针']);
  const submit = host.submit;
  host.submit = async (...args) => {
    const response = await submit(...args);
    for (const c of response.data.result.connections ?? [])
      for (const value of [c.name, c.connection_id]) if (value) markers.add(value);
    return response;
  };
  const leaks = text => [...markers].some(marker => text.includes(marker)) ||
    /\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b|(?:password|token|secret|api[_-]?key)\s*[:=]|bearer\s+\S+/i.test(text);
  function checkCache(pkg, raw = cache(pkg.id)) {
    if (!raw || leaks(raw)) return false;
    const data = JSON.parse(raw);
    return data.revision === pkg.revision && Number.isSafeInteger(data.savedAt) &&
      Object.keys(data).every(k => ['schema','items','revision','savedAt'].includes(k)) &&
      Array.isArray(data.items) && data.items.length > 0 && data.items.every(item =>
        Object.keys(item).every(k => ['title','type','container','semanticId','keywords','aliases'].includes(k)) &&
        [item.keywords, item.aliases].every(words => words === undefined ||
          (Array.isArray(words) && words.every(word => typeof word === 'string'))) &&
        typeof item.title === 'string' && typeof item.type === 'string');
  }
  const manager = createPluginManager({ host, panelTarget: () => null, isPlatformContainer: id => id === shell });
  const ui = manager.extensions.uiAccess(host);
  install(manager);
  let reader, active, release, root;
  const mounts = [], scans = {}, results = [];
  let presentations = 0;
  const activity = () => JSON.stringify([presentations, mounts, startup, violations, active, main.childElementCount,
    ui.snapshot().instances.length, document.querySelectorAll('[data-deviceforge-reveal]').length]);
  const navigation = performance.getEntriesByType('navigation')[0].type;
  const importer = createInstalledPackageImporter(location.origin);
  const watch = scope => {
    for (const name of ['click','input','change','submit','keydown','pointerdown'])
      scope.addEventListener(name, () => violations.push(name), true);
  };
  watch(document);
  async function present(request, signal) {
    presentations++;
    const { pluginId, route } = request;
    if (pluginId === active) return;
    const page = ui.catalog().pages.find(p => p.pluginId === pluginId && p.route === route);
    assert(page && route, '没有可跨页呈现的路径');
    await release?.();
    signal.throwIfAborted();
    const instanceId = 'host.' + pluginId;
    ui.open({ instanceId, workspaceId: 'host.workspace', provider: { pluginId, viewId: page.id } });
    mounts.push(pluginId);
    mounting(pluginId);
    try {
      release = await ui.mount(instanceId, main, host.signal);
      const assigned = main.firstElementChild;
      assert(assigned?.dataset.deviceforgePlugin === pluginId &&
        assigned.dataset.deviceforgeWorkspaceView === page.id, '宿主挂载容器不匹配');
      root = assigned.firstElementChild?.shadowRoot ?? assigned;
      if (root.host) watch(root);
      active = pluginId;
      const deadline = performance.now() + 2400;
      while (!buttons(root).some(b => caption(b) === targets[pluginId][0] && !b.disabled) &&
        performance.now() < deadline) await pause(30);
      await pause(180);
    } finally { mounting(null); }
  }
  async function directory() {
    const list = await reader.plugins.list();
    assert(!leaks(JSON.stringify(list)), '目录包含隐私样本');
    return list;
  }
  const controls = (list, id) => list.find(p => p.pluginId === id)?.locations.filter(l => l.source === 'static') ?? [];
  async function inspect(id, list) {
    const snapshot = await manager.inspectApplication(id);
    assert(!leaks(JSON.stringify(snapshot)), '诊断包含隐私样本');
    return inspectStats(snapshot.function_index, id, locations(list, id));
  }
  const navTarget = (id, title) => id + ':' + [...targets[id], ...fields[id]].indexOf(title);
  function reveal(id, title, locationId, signal) {
    if (fresh) return reader.navigation.revealLink(links[navTarget(id, title)], { signal });
    return reader.navigation.reveal({ pluginId: id, locationId, signal });
  }
  try {
    manager.register({ id: shell, trusted: true, plugin: {
      id: shell, apiVersion: 2, version: '1.0.0', panels: [],
      activate(context) { reader = context; context.navigation.registerPresenter(present); },
    } });
    await manager.load(shell);
    assert(reader.navigation.featureLinks === 1 && typeof reader.navigation.createLink === 'function' &&
      typeof reader.navigation.revealLink === 'function', '宿主未提供 featureLinks v1');
    for (const pkg of packages) {
      const { id, entryPath, version, base, revision } = pkg;
      const cached = cache(id);
      const report = { id, version, cachedBeforeLoad: !!cached && JSON.parse(cached).revision === revision, buttons: [] };
      if (fresh) {
        assert(cached === null, '新标签页已有会话缓存');
        const stored = await slot(id);
        assert(stored?.revision === revision && !!stored.text && checkCache(pkg, stored.text), '新标签页未找到有效持久目录');
      }
      if (replacement || retired) {
        const previous = COLD_PACKAGES.find(p => p.id === id);
        assert(checkCache(previous, cached), '缺少旧版会话缓存，无法验证失效');
        const stored = await slot(id);
        assert(stored?.revision === (retired ? previous.nextRevision : previous.revision), '切换前持久版本不符');
      }
      results.push(report);
      scans[id] = 0;
      // Use the installed loader + importer, not a re-bundled plugin. On reload deliberately
      // withhold discovery so a cold lookup can succeed only from the same-revision cache.
      const source = createInstalledPackageLoader({ id, entryPath, version },
        (url, signal, descriptor, accept) => importer(url, signal, descriptor, catalog => {
          assert(catalog.revision === revision, '安装包 revision 不匹配');
          accept(!cold ? { revision } : { ...catalog, discoverControls: async signal => {
            scans[id]++;
            const hints = await catalog.discoverControls(signal);
            report.extracted = hints.length;
            return hints;
          } });
        }), () => base + entryPath);
      manager.register(source);
      await manager.load(id);
    }
    const deadline = performance.now() + (cold ? 18000 : 10000);
    let list;
    do {
      list = await directory();
      if (replacement || retired) {
        const slots = await Promise.all(packages.map(p => slot(p.id)));
        if (slots.every((s, i) => s?.revision === packages[i].revision && !s.text && !cache(packages[i].id))) break;
      } else if (packages.every(p => controls(list, p.id).length && checkCache(p))) break;
      await pause(75);
    } while (performance.now() < deadline);
    assert(!main.childElementCount && !mounts.length && !startup.length && !ui.snapshot().instances.length,
      '冷查询提前触发页面或业务初始化');
    if (replacement || retired) {
      const stale = await noNavigation(reader.navigation, Object.values(links), 'location_not_found', activity);
      list = await directory();
      for (const report of results) {
        const pkg = packages.find(p => p.id === report.id);
        const stored = await slot(pkg.id);
        report.inspect = await inspect(pkg.id, list);
        report.coldCount = controls(list, pkg.id).length;
        report.passed = !report.coldCount && !scans[pkg.id] && !cache(pkg.id) && report.inspect.consistent &&
          report.inspect.cache.status === 'miss' && report.inspect.scan.runs === 0 &&
          stored?.revision === pkg.revision && !stored.text;
      }
      return { results, stale, passed: stale.passed && results.every(r => r.passed) &&
        !presentations && !startup.length && !violations.length };
    }
    // Freeze both search results before the first presenter invocation.
    const searches = await Promise.all(results.map(async report => {
      const { id } = report;
      const indexed = controls(list, id);
      report.coldCount = indexed.length;
      report.coldMounted = indexed.filter(l => l.mounted).length;
      report.cold = coverage(list, id, indexed);
      report.signature = await signature(locations(list, id));
      report.inspectCold = await inspect(id, list);
      const pkg = packages.find(p => p.id === id);
      const stored = await slot(id);
      report.cacheSafeBeforeMount = checkCache(pkg) && stored?.revision === pkg.revision &&
        !!stored.text && checkCache(pkg, stored.text);
      if (cold) for (const title of [...targets[id], ...fields[id]]) {
        const matches = fields[id].includes(title) ? fieldHits(indexed, title) :
          indexed.filter(l => l.title === title && l.controlType === 'button');
        if (matches.length !== 1) continue;
        const url = await reader.navigation.createLink({ pluginId: id, locationId: matches[0].locationId });
        assert(typeof url === 'string' && url.length > 0 && !leaks(url), '冷目录未生成安全深链');
        links[navTarget(id, title)] = url;
      }
      return targets[id].map(title => indexed.filter(l => l.title === title && l.controlType === 'button'));
    }));
    const linkCount = new Set(Object.values(links)).size;
    const invalid = await noNavigation(reader.navigation, invalidLinks(Object.values(links)[0] ?? 'deviceforge://feature/v1/!'),
      'invalid_link', activity);
    assert(!presentations && !mounts.length && !startup.length, '生成或拒绝深链时意外挂载');
    for (const report of reload ? [...results].reverse() : results) {
      const { id } = report;
      const hits = searches[results.indexOf(report)];
      for (const [i, matches] of hits.entries()) {
        const title = targets[id][i];
        const item = matches[0];
        const row = { title, hits: matches.length, available: item?.available, passed: false };
        report.buttons.push(row);
        if (matches.length !== 1 || item.mounted) continue;
        const before = mounts.length;
        const result = await reveal(id, title, item.locationId, AbortSignal.timeout(4000));
        row.crossPage = mounts.length === before + 1 && mounts.at(-1) === id;
        row.code = result.code;
        const candidates = active === id ? buttons(root).filter(b => caption(b) === title && b.checkVisibility()) : [];
        row.exact = candidates.length === 1 && exactHighlight(candidates[0]);
        const after = controls(await directory(), id).find(l => l.locationId === item.locationId);
        row.bound = !!(after?.mounted && after.precise);
        row.passed = result.ok && result.locationId === item.locationId && row.bound && row.exact &&
          row.crossPage === (i === 0);
      }
      await pause(100);
      const live = await directory();
      const items = locations(live, id).filter(l => l.controlType);
      report.afterMount = coverage(live, id, items);
      report.afterMount.staticLocatable = controls(live, id).filter(locatable).length;
      report.inspectMounted = await inspect(id, live);
      // Additional non-button probes: no typing, focus, selection, or synthetic events.
      report.fields = [];
      for (const title of fields[id]) {
        const nodes = active === id ? [...root.querySelectorAll('input,select')].filter(el =>
          el.getAttribute('aria-label') === title && el.checkVisibility()) : [];
        const ids = new Set(fieldHits(controls(list, id), title).map(l => l.locationId));
        const matches = items.filter(l => ids.has(l.locationId) && locatable(l));
        const row = { title, cold: ids.size === 1, attempted: false };
        report.fields.push(row);
        if (nodes.length !== 1 || matches.length !== 1) continue;
        row.attempted = true;
        const { locationId } = matches[0];
        const result = await reveal(id, title, locationId, AbortSignal.timeout(1500));
        row.exact = exactHighlight(nodes[0]);
        row.passed = result.ok && result.locationId === locationId && row.exact;
      }
      await pause(80);
      report.passed = report.cachedBeforeLoad === reload && scans[id] === Number(cold) &&
        report.inspectCold.consistent && report.inspectMounted.consistent &&
        report.inspectCold.scan.runs === Number(cold) && (cold || report.inspectCold.cache.status === 'hit') &&
        (!fresh || report.inspectCold.cache.source === 'indexedDB') &&
        report.cacheSafeBeforeMount && report.fields.every(f => f.cold && f.attempted && f.passed) &&
        (!cold || report.extracted > 0) &&
        report.coldMounted === 0 && report.buttons.every(b => b.passed) && mounts.filter(x => x === id).length === 1;
    }
    const privateData = packages.some(p => leaks(cache(p.id) ?? ''));
    const cacheValid = (await Promise.all(packages.map(async p => {
      const stored = await slot(p.id);
      return checkCache(p) && stored?.revision === p.revision && !!stored.text && checkCache(p, stored.text);
    }))).every(Boolean);
    const initialized = ['sku.connections', 'sku.accounts', 'sku.settings', 'capabilities', 'connection_list',
      'workspace_read'].every(name => startup.includes(name));
    return { navigation, scans, mounts, results, startup, initialized, violations, privateData, cacheValid,
      ...(cold && { links }), ...(fresh && { emptySessionAtOpen: window.emptyAtOpen }),
      linkCount, invalid, via: fresh ? 'revealLink' : 'reveal',
      passed: initialized && linkCount === 10 && invalid.passed &&
        results.every(r => r.passed) && cacheValid && !privateData && violations.length === 0 };
  } finally {
    await release?.();
    await manager.dispose();
  }
};
