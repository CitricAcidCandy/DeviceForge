import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { officialSources } from '../plugin-releases/official.mjs';
import { fileURLToPath } from 'node:url';
import { officialPluginPlan, pluginComposition } from '../plugin-releases/official-plugin-groups.mjs';
import { composeOfficialManifest, composeOfficialMarket } from '../plugin-releases/compose-official-plugin.mjs';

const root = new URL('../../', import.meta.url);
async function identities(directory) {
  const entries = [];
  for (const child of await readdir(new URL(directory, root), { withFileTypes: true })) {
    if (!child.isDirectory()) continue;
    try { entries.push(JSON.parse(await readFile(new URL(`${directory}/${child.name}/manifest.json`, root), 'utf8'))); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return entries;
}

test('官方组合覆盖全部来源一次，鸿蒙预览与服务端同包发布', async () => {
  const browsers = await identities('frontend/plugins');
  const servers = (await officialSources(fileURLToPath(root))).reports;
  const plan = officialPluginPlan({ browsers, servers });
  assert.equal(plan.filter(group => group.browser).length, browsers.length);
  // 9 个组合共收纳 10 个服务端组件，分析插件同时包含 DEX 和 MessagePack。
  assert.equal(plan.length, browsers.length + servers.length - 10);
  assert.equal(plan.filter((group) => group.browser && group.servers.length).length, 9);
  assert.deepEqual(plan.find(group => group.id === 'harmony-device'), {
    id: 'harmony-device', browser: 'deviceforge_harmony', servers: ['harmony-device'],
  });
  const components = plan.flatMap((group) => [group.browser, ...group.servers].filter(Boolean));
  assert.deepEqual(components.sort(), [...browsers, ...servers].map(item => item.id).sort());
  assert.equal(new Set(components).size, components.length);
  assert.deepEqual(plan.find((group) => group.id === 'ai-assistant').servers, ['ai-assistant']);
  assert.equal(plan.find((group) => group.id === 'ai-sdk').browser, null);
  const bundled = officialPluginPlan({ browsers, servers, exclude: ['ai-assistant', 'ai-sdk'] });
  assert.equal(bundled.length, plan.length - 2);
  assert.equal(bundled.some((group) => group.browser === 'deviceforge_ai'), false);
  assert.throws(() => officialPluginPlan({ browsers, servers, exclude: ['unknown'] }), /无效/);
});

const component = (id, kind) => ({ id, kind, version: '0.1.1', variants: [{
  platform: kind === 'browser' ? 'any' : 'win32-x64', path: `blobs/${'a'.repeat(64)}`,
  sha256: 'a'.repeat(64), size: 1, format: 'tgz',
}] });
const release = (id, components) => ({ format_version: 2, host_api_version: 2, id,
  version: '0.1.1', name: id, description: '中文说明', components,
  dependencies: { format_version: 1, dependencies: [] }, requirements: [], tools: [],
});

test('复合清单保留原组件身份与配置指针，市场类型由组件推导', () => {
  const backend = release('settings', [component('settings', 'server')]);
  backend.requirements.push({ component_id: 'settings', config_pointer: '/storage_root',
    title: '存储目录', description: '实际目录', required: true, sensitive: false });
  const browser = release('deviceforge_settings', [component('deviceforge_settings', 'browser')]);
  const composed = composeOfficialManifest({ id: 'settings', browser: browser.id, servers: ['settings'] }, [backend, browser]);
  assert.deepEqual(composed.components.map((entry) => entry.id), ['settings', 'deviceforge_settings']);
  assert.deepEqual(composed.requirements, backend.requirements);
  assert.equal(pluginComposition(composed.components), 'composite');
  const market = composeOfficialMarket(composed, [{ id: 'settings', categories: ['utility'], details: {}, supports_mcp: 'server' }]);
  assert.equal(market.id, 'settings');
  assert.equal(market.details.plugin_kind, 'composite');
  assert.equal(market.visibility, 'market');
  assert.deepEqual(market.categories, ['function']);
  assert.throws(() => composeOfficialManifest({ id: 'settings', browser: 'missing', servers: ['settings'] }, [backend, browser]), /遗漏/);
});
