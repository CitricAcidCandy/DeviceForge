import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { localPluginPlan } from '../plugin-releases/local-plugin-cache.mjs';
import { buildOfficialPluginReleases } from '../plugin-releases/build-official-plugin-releases.mjs';
import { digestBytes } from '../plugin-releases/pack.mjs';

async function fixture(t) {
  const parent = await realpath(process.env.DEVICEFORGE_TEST_TEMP ?? tmpdir());
  const root = await mkdtemp(join(parent, 'local-zip-'));
  t.after(async () => {
    assert.equal(dirname(await realpath(root)), parent);
    await rm(root, { recursive: true, force: true });
  });
  async function put(file, data = 'x') {
    const path = join(root, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, typeof data === 'string' ? data : JSON.stringify(data));
  }
  for (const name of [
    'package.json',
    'package-lock.json',
    'cli/src/paths.mjs',
    'scripts/plugin-releases/pack.mjs',
    'frontend/package.json',
    'frontend/package-lock.json',
    'frontend/scripts/build.ts',
    'frontend/src/app/styles.css',
    'frontend/vite.config.ts',
    'backend/Cargo.lock',
    'backend/Cargo.toml',
    'backend/crates/server/src/bin/validate-plugin.rs',
    ...['plugin-sdk', 'plugin-tools', 'contracts'].map(
      (id) => 'frontend/node_modules/@deviceforge/' + id + '/package.json',
    ),
  ])
    await put(name);
  const groups = [
    { id: 'mobile', browser: 'panel', servers: ['mobile', 'bridge'] },
    { id: 'ios', browser: null, servers: ['ios'] },
    { id: 'screen', browser: 'screen', servers: [] },
    { id: 'shell', browser: 'shell', servers: [] },
  ];
  const servers = ['mobile', 'bridge', 'ios'].map((id) => ({ id, directory: id }));
  const browsers = ['panel', 'screen', 'shell'].map((id) => ({
    id,
    directory: join(root, 'frontend/plugins', id),
  }));
  const packages = [];
  const shared = join(root, 'backend/crates/shared');
  await put('backend/crates/shared/lib.rs');
  packages.push({ manifest_path: join(shared, 'Cargo.toml'), dependencies: [] });
  for (const { id } of servers) {
    await put('backend/plugins/' + id + '/release.json', {
      dependencies: { dependencies: id === 'mobile' ? [{ id: 'tool' }] : [] },
    });
    packages.push({
      manifest_path: join(root, 'backend/plugins', id, 'Cargo.toml'),
      dependencies: id === 'bridge' ? [] : [{ path: shared }],
    });
  }
  for (const [id, dep] of [['panel', 'devices'], ['screen', 'panel'], ['shell'], ['devices']])
    await put(
      'frontend/plugins/' + id + '/package.json',
      dep ? { dependencies: { [dep]: 'file:../' + dep } } : {},
    );
  const reports = [];
  for (const { id } of groups) {
    const dir = 'artifacts/plugins/' + id + '/';
    const report = {
      id,
      components: [{ id }],
      archive: join(root, dir, 'plugin.zip'),
      size: 1,
      sha256: digestBytes('x'),
    };
    await put(dir + 'plugin.zip');
    await put(dir + 'pack-report.json', report);
    await put(dir + '.deviceforge-build.json', {
      format_version: 1,
      owner: 'official-plugin:' + id,
    });
    for (const name of ['release.json', 'market.json', 'component.tgz', 'blobs/data'])
      await put(dir + name);
    reports.push(report);
  }
  const catalog = { groups, servers, browsers };
  const local = { rust: { packages }, log: () => {} };
  const plan = (fresh = false, inventory) =>
    localPluginPlan(root, catalog, inventory, { ...local, fresh });
  const changed = async (...args) => (await plan(...args)).changed.map((x) => x.id);
  return { root, plan, changed, put, reports, catalog, local };
}

test('统一构建入口在全命中时跳过两侧构建，局部失效时仅调度需要的组件', async (t) => {
  const { root, plan, reports, put, catalog, local } = await fixture(t);
  await (await plan()).finish(reports);
  const calls = [];
  const run = () =>
    buildOfficialPluginReleases(
      { root, local },
      {
        officialPluginCatalog: async () => catalog,
        buildServerReleases: async ({ exclude }) => {
          calls.push(['server', exclude]);
          throw Error('停止测试构建');
        },
        execute: async (_, args) => {
          calls.push(['browser', args.at(-1)]);
          throw Error('停止测试构建');
        },
      },
    );
  const report = await run();
  assert.deepEqual(calls, []);
  assert.deepEqual(report.reports, reports);
  assert.equal(report.kind, 'local_plugin_archives');
  assert.equal(report.source_baseline, undefined);
  await put('backend/plugins/ios/config.json');
  await assert.rejects(run(), /停止测试构建/);
  assert.deepEqual(calls, [['server', ['mobile', 'bridge']]]);
  assert.equal(
    JSON.parse(await readFile(join(root, 'artifacts/plugins/build-report.json'), 'utf8')).complete,
    false,
  );
  await rm(join(root, 'backend/plugins/ios/config.json'));
  await put('frontend/plugins/screen/src/ui.ts');
  await assert.rejects(run(), /停止测试构建/);
  assert.deepEqual(calls.at(-1), ['browser', 'screen']);
  assert.equal(calls.length, 2);
});

test('首次全部打包，第二次全命中，强制重打和损坏的索引均不会误用旧包', async (t) => {
  const { plan, changed, reports, put } = await fixture(t);
  const all = reports.map((r) => r.id);
  assert.deepEqual(await changed(), all);
  await (await plan()).finish(reports);
  const hot = await plan();
  assert.deepEqual(hot.changed, []);
  assert.deepEqual((await hot.finish([])).reports, reports);
  assert.deepEqual(await changed(true), all);
  await put('artifacts/build-cache/local-plugin-cache.json', '{');
  assert.deepEqual(await changed(), all);
});

test('复合插件按发布 ID 重建，追踪 Rust 和递归 file: 依赖并合并完整清单', async (t) => {
  const { plan, changed, reports, put } = await fixture(t);
  await (await plan()).finish(reports);
  await put('backend/plugins/bridge/assets/device.dex.b64');
  const partial = await plan();
  assert.deepEqual(
    partial.changed.map((g) => g.id),
    ['mobile'],
  );
  const next = await partial.finish([reports[0]]);
  assert.deepEqual(next.reports, reports);
  assert.deepEqual(next.reused, ['ios', 'screen', 'shell']);
  assert.deepEqual(await changed(), []);
  await put('frontend/plugins/devices/src/view.tsx');
  assert.deepEqual(await changed(), ['mobile', 'screen']);
  await put('backend/crates/shared/lib.rs', 'y');
  assert.deepEqual(await changed(), ['mobile', 'ios', 'screen']);
  await put('frontend/src/app/styles.css', 'y');
  assert.equal((await changed()).length, 4);
});

test('ZIP、旁置组件、市场资料和资源缺失或损坏时只重打受影响插件', async (t) => {
  const { plan, changed, reports, put, root } = await fixture(t);
  await (await plan()).finish(reports);
  for (const name of [
    'plugin.zip',
    'component.tgz',
    'market.json',
    'blobs/data',
    'release.json',
    'pack-report.json',
    '.deviceforge-build.json',
  ]) {
    const path = 'artifacts/plugins/screen/' + name;
    const previous = await readFile(join(root, path), 'utf8');
    await put(path, 'y');
    assert.deepEqual(await changed(), ['screen']);
    await put(path, previous);
  }
  await rm(join(root, 'artifacts/plugins/ios/plugin.zip'));
  assert.deepEqual(await changed(), ['ios']);
});

test('库存只使声明使用该工具的插件失效，工具归档摘要不匹配时报错', async (t) => {
  const { plan, changed, reports, put, root } = await fixture(t);
  await (await plan()).finish(reports);
  const inventory = join(root, 'tools.json');
  await put('tool.zip');
  await put('tools.json', {
    format_version: 1,
    platform: 'win32-x64',
    redistribution_ready: true,
    tools: { tool: { file: 'tool.zip', sha256: digestBytes('x'), size: 1 } },
  });
  assert.deepEqual(await changed(false, inventory), ['mobile']);
  await put('tool.zip', 'y');
  await assert.rejects(changed(false, inventory), /摘要/);
});

test('构建中途输入变化或复用产物被改动时拒绝刷新缓存', async (t) => {
  const { plan, changed, reports, put } = await fixture(t);
  const cold = await plan();
  await put('backend/plugins/ios/README.md');
  await assert.rejects(cold.finish(reports), /输入发生变化/);
  assert.equal((await changed()).length, 4);
  await (await plan()).finish(reports);
  await put('backend/plugins/ios/README.md', 'y');
  const partial = await plan();
  await put('artifacts/plugins/shell/plugin.zip', 'z');
  await assert.rejects(partial.finish([reports[1]]), /复用产物发生变化/);
  assert.deepEqual(await changed(), ['ios', 'shell']);
});
