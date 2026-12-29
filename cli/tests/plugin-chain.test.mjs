import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, cp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { normalizeManifest, componentMetadata, validateDependencies } from '../src/plugin-authoring/core/index.mjs';
import { installMarketPluginChain } from '../src/plugin-chain.mjs';
import { planPublication } from '../../scripts/plugin-releases/publish.mjs';
import { packPlugin } from '../src/plugin-authoring/pack.mjs';
import { parseOptions } from '../src/options.mjs';

const edge = id => ({ id, name: id, purpose: '展示' });
const deps = (...plugins) => ({ format_version: 1, dependencies: [], plugins });

test('插件与内置库使用正式依赖字段并严格校验', () => {
  const item = { ...edge('provider'), version_requirement: '>=1, <2', services: ['api.read@1'] };
  const bundled = [{ ...edge('lib'), version: '1.0.1' }];
  validateDependencies({ ...deps(item), bundled });
  for (const change of [{ services: ['provider'] }, { source: 'url' }, { required: 1 },
    { version_requirement: 'latest' }, { extension_points: ['a@1','a@2'] }])
    assert.throws(() => validateDependencies(deps({ ...item, ...change })));
  assert.throws(() => validateDependencies(deps(item, item)));
  assert.throws(() => validateDependencies(deps(item), { releaseId: 'provider' }));
  assert.throws(() => validateDependencies({ ...deps(), bundled: [{ ...edge('lib'), version: '^1' }] }));
  for (const kind of ['browser', 'server']) {
    const manifest = normalizeManifest({
      manifest_version: 1, id: 'demo', version: '1.0.0', name: '测试', description: '依赖示例',
      dependencies: { ...deps(item), bundled },
      components: [{ id: 'demo', kind, files: ['index.js'], entrypoints: {
        any: { runtime: kind === 'browser' ? 'browser' : 'node', path: 'index.js' },
      } }],
    });
    const generated = componentMetadata(manifest, manifest.components[0], manifest.release.dependencies);
    assert.deepEqual(JSON.parse(generated.get('dependencies.json')), { ...deps(item), bundled });
  }
});

test('更新前确认递归计划，按宿主顺序新增共享依赖，根更新保留修订', async () => {
  const entries = ['demo','shared','child'].map((id, index) => ({
    kind: 'plugin', id, version: '1.0.0', metadata_version: 1, resource_id: String(index).repeat(64),
    details: { release_format_version: 2, host_api_version: 2,
      dependencies: index === 0 ? deps(edge('shared'), { ...edge('child'), required: false }) :
        index === 1 ? deps(edge('child')) : deps() },
  }));
  const calls = [];
  let childStatus = 'enabled';
  const context = { environment: {}, transport: async (url, init) => {
    if (url.pathname === '/api/v1/catalog')
      return Response.json({ entries, limit: 100, offset: 0, total: entries.length });
    const body = JSON.parse(init.body);
    const reply = (data, status) => Response.json({ data, log_id: 'id' },
      { status, headers: { 'x-deviceforge-log-id': 'id' } });
    if (url.pathname.endsWith('/graph')) {
      assert.equal(body.candidates.length, 3);
      return reply({ issues: [], install_order: ['child','shared'], edges: [
        { parent: 'demo', kind: 'plugin', id: 'child', required: false },
        { parent: 'demo', kind: 'plugin', id: 'shared', required: true },
      ] }, 200);
    }
    calls.push([init.method, body.source.release_id, body.expected_revision]);
    return reply({ id: 'b74a877b-d990-4c46-be45-08c6c4018d3b', operation: 'installation.install',
      status: 'succeeded', result: { id: body.source.release_id, version: body.source.version,
        revision: body.source.manifest_sha256, enabled: childStatus === 'enabled', status: childStatus },
      error: null, created_at: 0 }, 202);
  }};
  const args = ['plugin','update','demo','demo','--expected-revision','f'.repeat(64),
    '--optional-plugins','child','--marketplace-url','https://test.invalid'];
  for (const invalid of ['unknown', 'shared']) {
    await assert.rejects(installMarketPluginChain(parseOptions(args.map(v => v === 'child' ? invalid : v)), context),
      /不是当前计划中可选的插件/);
  }
  let digest;
  await assert.rejects(installMarketPluginChain(parseOptions(args), context), error => {
    digest = error.message.match(/--confirm-plugins ([0-9a-f]{64})/)?.[1];
    return Boolean(digest);
  });
  assert.equal(calls.length, 0);
  for (childStatus of ['dependencies_required', 'configuration_required']) {
    await assert.rejects(installMarketPluginChain(parseOptions([...args,'--confirm-plugins',digest]), context),
      new RegExp(childStatus + '.*重新预检'));
    assert.deepEqual(calls.splice(0), [['POST','child',null]]);
  }
  childStatus = 'enabled';
  await installMarketPluginChain(parseOptions([...args,'--confirm-plugins',digest]), context);
  assert.deepEqual(calls, [['POST','child',null],['POST','shared',null],['PUT','demo','f'.repeat(64)]]);
});

test('即使待更新版本未声明插件依赖，也不能破坏已安装使用者的版本要求', async () => {
  let writes = 0;
  await assert.rejects(installMarketPluginChain({
    source: 'provider', updateId: 'provider', expectedRevision: 'd'.repeat(64),
    marketplaceUrl: 'https://test.invalid',
  }, { environment: {}, transport: async url => {
    if (url.pathname === '/api/v1/catalog')
      return Response.json({ entries: [{ id: 'provider', kind: 'plugin', metadata_version: 1,
        version: '2.0.0', resource_id: 'f'.repeat(64),
        details: { release_format_version: 2, host_api_version: 2 } }], limit: 100, offset: 0, total: 1 });
    if (!url.pathname.endsWith('/graph')) writes++;
    return Response.json({ data: { issues: ['候选版本与已安装使用者冲突'] }, log_id: 'id' },
      { headers: { 'x-deviceforge-log-id': 'id' } });
  }}), /已安装使用者冲突/);
  assert.equal(writes, 0);
});

// 设置 DEVICEFORGE_PLUGIN_FIXTURES 指向业务插件工作区；只复制打包输入，不改源、不发布。
const root = process.env.DEVICEFORGE_PLUGIN_FIXTURES;
test('真实插件按双端开发指南打包，分发元数据保留直接声明', { skip: !root }, async () => {
  const guide = await readFile(new URL('../../backend/vendor/deviceforge-plugin-guide/docs/frontend/dependencies.md', import.meta.url), 'utf8');
  const [events, automation, requirements] = [...guide.matchAll(/```json\s*([\s\S]*?)```/g)]
    .slice(0,3).map(m => JSON.parse(m[1]));
  const temp = await mkdtemp(join(tmpdir(), 'chain-'));
  const json = async file => JSON.parse(await readFile(file, 'utf8'));
  try {
    for (const [name, dependencies] of [['event_check', events], ['playwright_bridge', automation]]) {
      const source = name === 'event_check' ? join(root, name) : join(root, name, '.build');
      const base = join(temp, name);
      await mkdir(base);
      const value = await json(join(source, 'manifest.json'));
      assert.equal(value.id, name);
      assert.deepEqual(new Set(value.market.details.plugin_dependencies.map(x => x.id)),
        new Set(dependencies.plugins.map(x => x.id)));
      delete value.market.details.plugin_dependencies;
      value.dependencies = dependencies;
      value.version += '+local.1';
      if (dependencies === automation) {
        assert.equal((await json(join(source, 'runtime/package.json'))).version, automation.bundled[0].version);
        const server = value.components.find(c => c.kind === 'server');
        const browser = value.components.find(c => c.kind === 'browser');
        browser.plugin.config_subscriptions = value.market.details.config_subscriptions;
        delete value.market.details.config_subscriptions;
        delete value.market.details.runtime_dependencies;
        server.plugin.configuration.schema.properties.nodePath = { type: 'string', maxLength: 1024 };
        server.entrypoints['win32-x64'].dependency = { id: 'node', entry: 'main' };
        value.requirements.push(requirements[0]);
      }
      for (const path of new Set(value.components.flatMap(c => c.files)))
        await cp(join(source, path), join(base, path), { recursive: true });
      const manifest = join(base, 'manifest.json');
      await writeFile(manifest, JSON.stringify(value));
      const destination = join(temp, name + '-packed');
      await packPlugin({ source: manifest, destination, platform: 'win32-x64' });
      const release = await json(join(destination, 'release.json'));
      const market = await json(join(destination, 'market.json'));
      assert.deepEqual(release.dependencies, dependencies);
      assert.deepEqual(market.details.dependencies, dependencies);
      const { entry, manifest: online } = await planPublication({ directory: destination, server: 'https://test.invalid' });
      assert.deepEqual(entry.details.dependencies, online.dependencies);
      const candidate = { id: release.id, version: release.version, kind: 'release', dependencies: release.dependencies };
      const fixture = new URL('../../backend/crates/domain/src/plugin_dependencies/fixtures/' + name + '.json', import.meta.url);
      assert.deepEqual(await json(fixture), candidate);
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
