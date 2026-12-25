import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { createNavigation } from '../../frontend/src/plugins/navigation.ts';
import { createPluginDirectory } from '../../frontend/src/plugins/plugin-directory.ts';
import { DeviceInspector } from '../../frontend/plugins/devices/src/device-inspector.tsx';
import { registerDeviceName } from '../../frontend/plugins/devices/src/device-name.ts';
import { DEFAULT_DEVICE_LAYOUT, DEVICES_WORKSPACE_ID, DEVICE_WORKBENCH_INSTANCE_ID, DEVICE_WORKBENCH_VIEW_ID } from '../../frontend/plugins/devices/src/contracts.ts';
import { createShellController, normalizeRoute } from '../../frontend/plugins/default-shell/src/controller.ts';
import { presentView, resolvePresentation } from '../../frontend/plugins/default-shell/src/navigation.ts';
import createSearch from '../../../DeviceForge_plugin/global_search/dist/browser/index.js';
import searchManifest from '../../../DeviceForge_plugin/global_search/manifest.json';
import createHelper from '../../../DeviceForge_plugin/apktool_package_names/browser/index.js';
import manifest from '../../../DeviceForge_plugin/apktool_package_names/manifest.json';
import { AppLauncher, launcherActions } from '../../frontend/plugins/device-views/src/pages/devices/screen/AppLauncher.tsx';
import { registerLauncherName, LauncherNameContext } from '../../frontend/plugins/device-views/src/application-name.ts';
import { capabilityGate } from '@deviceforge/business-kit/device';

const device = 'deviceforge_devices', views = 'deviceforge_device_views', shell = 'deviceforge_shell';
const provider = manifest.components.find(c => c.kind === 'browser').id;
const server = manifest.components.find(c => c.kind === 'server').id;
const operation = 'plugin.apktool_package_names.resolve';
const prefetch = [];
let testing = false;
const subscribe = () => () => {};
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const actions = [], errors = [], reports = [];
const action = () => actions.push('business action');
const assert = (ok, message) => { if (!ok) throw Error(message); };
function inventory() {
  let contribution;
  const definition = { id: 'deviceforge_devices.profiles', version: '1', title: '设备资料',
    provider: { pluginId: device, generation: 1 } };
  const points = {
    subscribe,
    contribute(entry) {
      const update = value => { contribution = { ...value, state: 'active', provider: { pluginId: provider, generation: 1 } }; };
      update(entry);
      return { update, dispose() {} };
    },
    list: point => point.id === definition.id && point.version === definition.version ? [contribution] : [],
    catalog() {
      const { payload, ...entry } = contribution;
      return { definitions: [definition], contributions: [entry] };
    },
  };
  const { id, name, version } = manifest;
  const components = manifest.components.map(({ kind, id }) => ({ kind, id, version }));
  const paths = {
    '/api/v2/plugin-installations': [{ id, name, version, components, enabled: true, status: 'enabled' }],
    '/api/v2/plugins': [{ id: server, state: 'loaded', operations: [operation] }],
    '/api/v2/plugin-packages/browser': [{ id: provider, version }],
    '/api/v2/plugin-packages/server': [{ id: server, version }],
  };
  const transport = { async request({ method, path }) {
    if (method !== 'GET' || !paths[path]) return action();
    return { data: paths[path] };
  } };
  async function checkSources(plugins) {
    const backend = paths['/api/v2/plugins'][0];
    const cases = [
      [contribution, 'state', 'inactive', provider],
      [definition, 'version', '2', provider],
      [definition.provider, 'pluginId', views, provider],
      [contribution.provider, 'generation', 2, provider],
      [backend, 'state', 'unloaded', server],
      [backend, 'operations', [operation + '.other'], server],
    ];
    for (const [item, field, invalid, owner] of cases) {
      const original = item[field];
      item[field] = invalid;
      const entries = await plugins.list();
      item[field] = original;
      const found = entries.find(p => p.pluginId === owner)?.locations.some(l => l.feature);
      assert(!found, '误挂功能 ' + owner + ' ' + field + '=' + invalid);
    }
    return cases.length;
  }
  return { checkSources, transport, extensions: { points, catalog: () => ({}), subscribeEvent: subscribe } };
}
async function wait(read, message) {
  for (let i = 0; i < 120; i++) {
    if (errors.length) throw Error(errors.join('; '));
    const value = read();
    if (value) return value;
    await delay(30);
  }
  throw Error(message + JSON.stringify(reports) + document.body.innerText.slice(0, 350));
}

const overlays = {
  version: 1,
  async open({ mount }) {
    const dialog = document.createElement('dialog');
    const controller = new AbortController();
    document.body.append(dialog);
    dialog.showModal();
    async function close() {
      controller.abort();
      dialog.close();
      dialog.remove();
      await dispose?.();
    }
    const dispose = await mount(dialog, controller.signal, close);
    return { close, signal: controller.signal };
  },
};

function mountLauncher(context, snapshot) {
  const anchor = registerLauncherName(context);
  const identifier = 'org.fixture.demo';
  const capability = { id: 'packages', operation: 'fixture.packages', version: 1, scope: 'device', access: 'read' };
  snapshot.providers[0].definition.capabilities = [capability];
  snapshot.selected.capabilities.push({ id: 'packages', version: 1, available: true });
  const input = { type: 'object', properties: { launcher: { type: 'boolean' } }, required: [] };
  const data = [{ id: operation }, { id: capability.operation, input_schema: { properties: { input } } }];
  const catalog = { result: { data } };
  const done = (operation, result) => ({ data: { id: 'job', status: 'succeeded', operation, result }, logId: null });
  context.devices.invoke = async request => {
    if (testing || request.capability !== 'packages') return action();
    prefetch.push('packages');
    return done(capability.operation, { artifacts: [], result: { output: identifier,
      applications: [{ identifier, label: 'Raw App' }] } });
  };
  context.submit = async (id, args) => {
    if (testing || id !== operation || !args.identifiers.includes(identifier)) return action();
    prefetch.push(operation);
    return done(id, { matches: [{ identifier, project: 'Fixture App', channel: 'QA' }] });
  };
  const services = { context, devices: context.devices, operations: { subscribe, snapshot: () => catalog } };
  const listing = capabilityGate(snapshot, data, 'packages');
  assert(listing.capability, listing.reason);
  function Screen() {
    const [open, setOpen] = React.useState(false);
    const trigger = React.useRef(null);
    return <LauncherNameContext.Provider value={anchor}>
      <AppLauncher open={open} services={services} target={snapshot.selection} listing={listing}
        actions={launcherActions(snapshot, data)} trigger={trigger} show={() => setOpen(true)} close={() => setOpen(false)} />
    </LauncherNameContext.Provider>;
  }
  const root = document.createElement('section');
  document.querySelector('main').append(root);
  createRoot(root).render(<Screen />);
}

// Retain the launcher's prefetched data, but let the official controller manage
// workspace visibility and mount a fresh device inspector on every return.
function workspace() {
  const page = { pluginId: device, generation: 1, id: device + '.page', route: '/devices',
    title: '设备', workspaceId: DEVICES_WORKSPACE_ID };
  const settings = { pluginId: 'deviceforge_settings', generation: 1, id: 'deviceforge_settings.page',
    route: '/settings', title: '设置' };
  const view = { pluginId: device, generation: 1, id: DEVICE_WORKBENCH_VIEW_ID, title: '工作台' };
  const instance = { instanceId: DEVICE_WORKBENCH_INSTANCE_ID, workspaceId: page.workspaceId,
    provider: { pluginId: device, viewId: view.id }, visible: false };
  const ui = {
    subscribe, catalog: () => ({ pages: [page, settings], views: [view] }),
    snapshot: () => ({ instances: [instance], layouts: [{ workspaceId: page.workspaceId, layout: DEFAULT_DEVICE_LAYOUT }] }),
    readLayout: id => id === page.workspaceId ? DEFAULT_DEVICE_LAYOUT : undefined,
    setVisible(id, visible) {
      assert(id === instance.instanceId, '未知工作区实例 ' + id);
      instance.visible = visible;
    },
  };
  return { ui, instance };
}

function mountShell(context, instance, renderInspector) {
  const main = document.querySelector('main');
  const settings = document.createElement('section');
  settings.textContent = '设置';
  document.body.append(settings);
  location.hash = '/devices';
  const controller = createShellController(context, {}, location.hash);
  const transitions = [];
  function render() {
    settings.hidden = controller.snapshot().current?.page.route !== '/settings';
    main.hidden = !instance.visible;
    renderInspector(instance.visible);
  }
  controller.subscribe(render);
  render();
  window.addEventListener('hashchange', () => controller.navigate(location.hash));
  context.navigation.registerPresenter((request, signal) => {
    if (signal.aborted || context.signal.aborted) return;
    const state = controller.snapshot();
    const { route } = resolvePresentation(context, state, request);
    if (route && normalizeRoute(route) !== state.route) {
      controller.navigate(route);
      location.hash = controller.snapshot().route;
      transitions.push({ from: state.route, to: controller.snapshot().route, pluginId: request.pluginId });
    }
    if (request.locationId === 'view:' + request.entryId) presentView(controller, request);
  });
  return { settings, transitions, route: () => controller.snapshot().current?.page.route };
}

export async function check() {
  window.addEventListener('error', e => errors.push(e.error?.stack || e.message));
  window.addEventListener('unhandledrejection', e => errors.push(String(e.reason)));
  document.addEventListener('click', e => { if (!e.target.closest('dialog')) actions.push(e.target.outerHTML.slice(0, 90)); }, true);
  window.__DEVICEFORGE_HOST_UI__ = { React, Button: 'button', Input: 'input', cn: (...classes) => classes.filter(Boolean).join(' ') };
  const signal = new AbortController().signal;
  const reference = { providerId: 'android-device', generation: 'mock-1', localId: 'fixture' };
  const selected = { reference, state: 'online', model: 'Pixel Fixture', capabilities: [] };
  const snapshot = { selected, selection: reference, providers: [{ id: reference.providerId, generation: reference.generation,
    definition: { platform: 'android' } }], directories: [] };
  snapshot.directories.push({ provider: snapshot.providers[0], devices: [selected], discoveryJobId: 'local' });
  const devices = { snapshot: () => snapshot, subscribe, select: action };
  const { ui, instance } = workspace();
  const runtime = [device, views, provider, 'global_search', shell, 'deviceforge_settings']
    .map(id => ({ id, generation: 1, state: 'loaded' }));
  const nav = createNavigation({}, id => runtime.find(row => row.id === id) && { generation: 1, signal }, id => id === shell);
  const { checkSources, ...inventoryHost } = inventory();
  const host = { signal, devices, ui, ...inventoryHost };
  const directory = createPluginDirectory(host, () => runtime, nav.isAlias, nav.controls);
  const context = id => ({ ...host, onDispose() {}, plugins: directory.plugins, overlays,
    navigation: nav.access(id, signal, release => release, directory, result => reports.push(result)) });
  const helper = context(provider);
  helper.navigation.registerFeature = () => { throw Error('增强插件必须零适配'); };
  helper.sharedConfigs = { subscribe, get: () => ({ profiles: { fixture: { name: 'Fixture Device' } } }),
    getSnapshot: () => ({ version: '1' }) };
  await createHelper({ id: provider, version: manifest.version }).activate(helper);
  const search = createSearch(searchManifest);
  await search.activate(context(search.id));
  const deviceContext = context(device);
  registerDeviceName(deviceContext);
  const main = document.querySelector('main');
  deviceContext.navigation.bind(main, 'view:' + DEVICE_WORKBENCH_VIEW_ID);
  const inspector = document.createElement('div');
  main.append(inspector);
  const root = createRoot(inspector);
  const discovery = {};
  const router = mountShell(context(shell), instance, visible => root.render(visible &&
    <DeviceInspector context={deviceContext} devices={snapshot} reference={reference}
    selected={selected} visible={visible} instance={{ signal, snapshot: () => instance }}
    controls={{ subscribe, discoverySnapshot: () => discovery, select: action }}
    toggle={action} discover={action} openCapabilities={action} />));
  await wait(() => main.querySelector('h2')?.innerText === 'Fixture Device', 'DeviceInspector');
  mountLauncher(context(views), snapshot);
  await wait(() => prefetch.includes(operation), '预取模拟应用和别名');
  await delay(100);
  testing = true;
  const rejectedSources = await checkSources(directory.plugins);
  const results = [];
  for (const [owner, source, target, control, selector, label] of [
    [provider, 'point', device, 'device.name', 'h2', 'Fixture Device'],
    [server, 'operation', views, 'application.name', 'button[aria-label="启动 Fixture App · QA"] span', 'Fixture App · QA'],
  ]) {
    location.hash = '/settings';
    const onSettings = () => location.hash === '#/settings' && router.route() === '/settings' &&
      router.settings.checkVisibility() && !instance.visible && !main.checkVisibility() &&
      !main.querySelector('h2') && !document.querySelector(selector) && !document.querySelector('[data-deviceforge-reveal]');
    await wait(onSettings, '搜索前设备页面未隐藏 ' + control);
    const plugins = await directory.plugins.list();
    const component = plugins.find(p => p.pluginId === owner);
    const loc = component?.locations.find(l =>
      l.feature?.targetPluginId === target && l.feature.controlId === control);
    const anchor = plugins.find(p => p.pluginId === target)?.locations.find(l => l.anchorId === control);
    assert(loc?.available && anchor && loc.feature.targetLocationId === anchor.locationId,
      owner + ' ' + source + ': ' + JSON.stringify(loc ?? component));
    assert(loc.pluginId === owner && loc.feature.providerPluginId === owner && loc.feature.source === source, JSON.stringify(loc));
    assert(component.packageId === manifest.id && manifest.components.every(c =>
      component.components?.some(item => item.kind === c.kind && item.pluginId === c.id)), '安装包归属错误 ' + owner);
    await search.contributions.commands[0].execute();
    const input = document.querySelector('dialog input');
    input.value = 'ApkTool';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const options = () => [...document.querySelectorAll('dialog [role=option]')];
    const match = () => options().find(el => el.innerText.includes(loc.title));
    const entry = await wait(() => match() || options().find(el => el.innerText.includes(manifest.name) &&
      el.querySelector('button')), '搜索未命中 ' + loc.title);
    if (!match()) entry.querySelector('button').click();
    const row = await wait(match, '功能列表未命中 ' + loc.title);
    assert(row.getAttribute('aria-disabled') !== 'true', row.innerText);
    assert(onSettings() && router.transitions.length === results.length, '点击搜索结果前已提前定位');
    row.click();
    const layer = await wait(() => !document.querySelector('dialog') && document.querySelector('[data-deviceforge-reveal]'), loc.title);
    await delay(500);
    const node = [...document.querySelectorAll(selector)].find(el => el.innerText.trim() === label);
    const transition = router.transitions.at(-1);
    assert(router.transitions.length === results.length + 1 && transition.from === '/settings' &&
      transition.to === '/devices' && transition.pluginId === target, JSON.stringify(router.transitions));
    assert(location.hash === '#/devices' && router.route() === '/devices' && !router.settings.checkVisibility() &&
      instance.visible && main.contains(node) && node.checkVisibility({ visibilityProperty: true }), '跨页不可见 ' + label);
    const rect = layer.getBoundingClientRect(), expected = node.getBoundingClientRect();
    const delta = Math.max(...['x','y','width','height'].map(key => Math.abs(rect[key] - expected[key])));
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    assert(node.contains(hit) && delta <= 1, '高亮偏差 ' + delta + ' ' + hit?.outerHTML.slice(0, 130));
    const report = reports.at(-1);
    assert(report?.ok && report.locationId === loc.locationId && report.mounted, JSON.stringify(report));
    await wait(() => !document.querySelector('[data-deviceforge-reveal]'), '高亮未清理');
    assert(!actions.length, JSON.stringify(actions));
    results.push({ owner, source, target, control, title: loc.title, label, transition, node: node.tagName, delta });
  }
  assert(reports.length === results.length, '多余的导航请求 ' + JSON.stringify(reports));
  return { results, rejectedSources, prefetch, actions };
}
