import test from 'node:test';
import assert from 'node:assert/strict';
import { createFrontendRuntime } from '../src/app/runtime.ts';
import { createOfficialPlugins } from '../src/app/composition/official-plugins.ts';
import type { OfficialPluginSource } from '../src/app/composition/manifest-sources.ts';
import type { WebPlugin } from '../src/plugin-sdk/index.ts';
import { deferred, installedPackage, requestUrl, success } from './fixtures.ts';

async function fixture(status: string, enabled = true, bootstrapFallback = true, packagePresent = false,
  disabled = false, packagesReady?: Promise<void>) {
  const id = 'deviceforge_marketplace';
  const runtime = createFrontendRuntime({ baseUrl: 'http://127.0.0.1:7031', panelTarget: () => null,
    workspaceStorage: null, transport: async (input, options) => {
      assert.ok(!options?.method || options.method === 'GET', '回退不提交安装或启停写入');
      const path = requestUrl(input).pathname;
      if (path === '/api/v2/plugin-packages/browser') {
        await packagesReady;
        return success(packagePresent ? [installedPackage('browser', { id })] : []);
      }
      if (path === '/api/v2/plugin-installations') return success([{ id: 'marketplace', version: '1.0.0',
        revision: 'a'.repeat(64), name: '市场', description: '', enabled, status, installed_at: 1,
        tools: [], requirements: [], components: [{ id, kind: 'browser', version: '1.0.0',
          revision: 'a'.repeat(64), entry_path: 'dist/index.js', entry_url: null }] }]);
      throw new Error(`回退不得请求业务：${path}`);
    } });
  let activations = 0;
  const plugin: WebPlugin = { id, version: '1.0.0', apiVersion: 2, panels: [],
    activate: async () => { activations++; } };
  const source: OfficialPluginSource = { id, version: plugin.version, title: '市场启动回退',
    bootstrapFallback, loader: async () => plugin };
  const saved = new Map<string, string>();
  if (disabled) saved.set(`deviceforge.official:http://127.0.0.1:7031:${id}`, 'disabled');
  const official = createOfficialPlugins({ runtime, sources: [source], baseUrl: 'http://127.0.0.1:7031',
    persistence: { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => { saved.set(key, value); } } });
  return { id, official, runtime, activations: () => activations,
    async dispose() { official.dispose(); await runtime.dispose(); } };
}

test('完整安装先返回时启动回退仍等待浏览器目录，不把暂时未知误判为永久external', async () => {
  const packagesReady = deferred<void>();
  const current = await fixture('configuration_required', true, true, false, false, packagesReady.promise);
  const starting = current.official.start(current.runtime.host.signal);
  try {
    await new Promise<void>((done) => { setImmediate(done); });
    assert.equal(current.activations(), 0);
    packagesReady.resolve();
    await starting;
    assert.equal(current.activations(), 1);
    assert.equal(current.official.snapshot()[0]?.phase, 'loaded');
  } finally { packagesReady.resolve(); await starting; await current.dispose(); }
});

for (const status of ['configuration_required', 'dependencies_required']) {
  test(`生产启动回退在启用但${status}且浏览器未装载时可用，不POST`, async () => {
    const current = await fixture(status);
    try {
      await current.official.start(current.runtime.host.signal);
      assert.equal(current.official.snapshot()[0]?.phase, 'loaded');
      assert.equal(current.activations(), 1);
      assert.equal(current.runtime.bundledPlugins.has(current.id), true);
      await current.official.setEnabled(current.id, false, current.runtime.host.signal);
      assert.equal(current.official.snapshot()[0]?.phase, 'disabled');
      assert.equal(current.runtime.webPlugins.snapshot().length, 0);
    } finally { await current.dispose(); }
  });
}

for (const [title, status, enabled, marked, packagePresent, disabled] of [
  ['独立安装显式停用', 'configuration_required', false, true, false, false],
  ['正常可运行安装', 'enabled', true, true, false, false],
  ['恢复阻断', 'recovery_blocked', true, true, false, false],
  ['开发普通来源', 'dependencies_required', true, false, false, false],
  ['独立浏览器包已存在', 'dependencies_required', true, true, true, false],
  ['随附来源停用偏好', 'dependencies_required', true, true, false, true],
] as const) {
  test(`启动回退不遮盖${title}`, async () => {
    const current = await fixture(status, enabled, marked, packagePresent, disabled);
    try {
      await current.official.start(current.runtime.host.signal);
      assert.equal(current.activations(), 0);
      assert.equal(current.runtime.bundledPlugins.has(current.id), false);
      assert.equal(current.official.snapshot()[0]?.phase, 'external');
    } finally { await current.dispose(); }
  });
}
