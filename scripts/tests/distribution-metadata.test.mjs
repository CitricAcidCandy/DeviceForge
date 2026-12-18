import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { inside } from '../../cli/src/paths.mjs';
import { sha256 } from '../../cli/src/runtime.mjs';
import { npmCommand } from '../../cli/src/processes.mjs';
import { withBuildDirectory } from '../build-directory.mjs';
import { archiveMembers } from '../plugin-releases/archive.mjs';
import {
  createDistributionMetadata,
  writeDistributionMetadata,
} from '../distribution-metadata.mjs';
import { verifyPackage } from '../verify-package.mjs';

const repository = resolve(import.meta.dirname, '../..');
const testRoot = join(repository, 'artifacts/test-temp/distribution-metadata');
const configuration = JSON.parse(await readFile(join(repository, 'distribution.manifest.json')));
const packageManifest = {
  name: '@deviceforge/cli',
  version: '2.4.6',
  type: 'module',
  bin: { deviceforge: 'cli/bin/actual-entry.mjs' },
  files: ['cli/bin', 'runtime'],
};
const runtimeManifest = {
  format_version: 1,
  version: packageManifest.version,
  profile: 'release',
  web: 'web',
  platforms: [
    { platform: 'win32', arch: 'x64' },
    { platform: 'darwin', arch: 'arm64' },
    { platform: 'linux', arch: 'x64' },
  ],
};
const generate = (overrides = {}) =>
  createDistributionMetadata({
    configuration: structuredClone(configuration),
    packageManifest: structuredClone(packageManifest),
    runtimeManifest: structuredClone(runtimeManifest),
    ...overrides,
  });

async function put(root, path, content) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(
    join(root, path),
    typeof content === 'object' ? JSON.stringify(content) : content,
  );
}

async function fixture(run) {
  return withBuildDirectory(repository, join(testRoot, 'workspace'), async (root) => {
    try {
      await put(root, 'distribution.manifest.json', configuration);
      await put(root, 'package.json', packageManifest);
      await put(root, packageManifest.bin.deviceforge, 'console.log("受控夹具，不启动宿主");');
      await put(root, 'runtime/manifest.json', runtimeManifest);
      return await run(root);
    } finally {
      const actual = await realpath(root);
      assert.ok(actual !== (await realpath(testRoot)) && inside(await realpath(testRoot), actual));
      await rm(actual, { recursive: true, force: true });
    }
  });
}

test('固定身份及展示资料完整保留，版本、bin 与平台从真实清单派生', () => {
  const metadata = generate();
  for (const [key, value] of Object.entries(configuration)) assert.deepEqual(metadata[key], value);
  assert.equal(metadata.id, 'device_forge');
  assert.equal(metadata.kind, 'distribution');
  assert.equal(metadata.version, packageManifest.version);
  assert.deepEqual(metadata.details, {
    package_name: '@deviceforge/cli',
    entrypoint: 'cli/bin/actual-entry.mjs',
  });
  assert.deepEqual(metadata.platforms, ['windows', 'macos', 'linux']);
  assert.deepEqual(metadata.architectures, ['x64', 'arm64']);
  for (const key of ['source', 'sourceName', 'resource_id']) assert.ok(!(key in metadata));
  const optional = { ...configuration };
  for (const key of [
    'author',
    'license',
    'homepage',
    'visibility',
    'description',
    'keywords',
    'categories',
  ])
    delete optional[key];
  const defaults = generate({ configuration: optional });
  assert.equal(defaults.author, null);
  assert.equal(defaults.visibility, 'market');
  assert.deepEqual(defaults.categories, []);
});

test('非法静态配置及试图覆盖派生字段均拒绝', async (context) => {
  const invalid = [
    null,
    [],
    { metadata_version: 2 },
    { id: 'deviceforge' },
    { kind: 'plugin' },
    { name: '' },
    { name: '中'.repeat(54) },
    { summary: '中'.repeat(134) },
    { description: '中'.repeat(6667) },
    { keywords: 'CLI' },
    { keywords: [1] },
    { keywords: ['CLI', 'cli'] },
    { keywords: Array(65).fill('a') },
    { categories: ['bad category'] },
    { categories: Array(17).fill('a') },
    { applies_to: [] },
    { applies_to: [''] },
    { author: {} },
    { license: true },
    { homepage: 'file:///private' },
    { homepage: '无效网址' },
    { supports_mcp: 'invalid' },
    { supports_agent: 'true' },
    { restart_policy: 'invalid' },
    { visibility: 'public' },
    ...[
      'version',
      'platforms',
      'architectures',
      'details',
      'source',
      'sourceName',
      'resource_id',
      'unknown',
    ].map((key) => ({ [key]: '不能手填' })),
  ];
  for (const [index, value] of invalid.entries()) {
    await context.test(`非法配置 ${index + 1}`, () => {
      const input = value === null || Array.isArray(value) ? value : { ...configuration, ...value };
      assert.throws(() => generate({ configuration: input }), /宿主发行清单/);
    });
  }
});

test('包身份、版本、入口及运行清单不合法时拒绝合成', () => {
  for (const patch of [
    { name: 'another-package' },
    { version: 'invalid' },
    { version: ' 2.4.6 ' },
    { version: '2.4.7' },
    { bin: 'cli/bin/actual-entry.mjs' },
    { bin: {} },
    { bin: { deviceforge: '../outside.mjs' } },
    { bin: { deviceforge: '/absolute.mjs' } },
    { bin: { deviceforge: 'cli\\entry.mjs' } },
  ])
    assert.throws(() => generate({ packageManifest: { ...packageManifest, ...patch } }));
  for (const patch of [
    { format_version: 2 },
    { version: '2.4.5' },
    { platforms: [] },
    { platforms: [null] },
    { platforms: [{ platform: 'unknown', arch: 'x64' }] },
    { platforms: [{ platform: 'win32', arch: '' }] },
  ])
    assert.throws(
      () => generate({ runtimeManifest: { ...runtimeManifest, ...patch } }),
      /宿主发行清单/,
    );
});

test('复用运行目录时替换旧资料，版本与 bin 更新后重新读取且拒绝旧运行版本', async () =>
  fixture(async (root) => {
    await put(root, 'runtime/market.json', { version: '旧市场版本', summary: '旧资料' });
    const first = await writeDistributionMetadata({ root });
    assert.equal(first.version, '2.4.6');
    const nextPackage = {
      ...packageManifest,
      version: '2.4.7',
      bin: { deviceforge: 'cli/bin/next.mjs' },
    };
    await put(root, 'package.json', nextPackage);
    await put(root, nextPackage.bin.deviceforge, 'console.log("新入口夹具");');
    await put(root, 'distribution.manifest.json', { ...configuration, summary: '新的固定简介' });
    await assert.rejects(writeDistributionMetadata({ root }), /版本不一致/);
    assert.deepEqual(JSON.parse(await readFile(join(root, 'runtime/market.json'))), first);
    await put(root, 'runtime/manifest.json', { ...runtimeManifest, version: '2.4.7' });
    await writeDistributionMetadata({ root });
    const current = JSON.parse(await readFile(join(root, 'runtime/market.json')));
    assert.equal(current.version, '2.4.7');
    assert.equal(current.details.entrypoint, 'cli/bin/next.mjs');
    assert.equal(current.summary, '新的固定简介');
    await rm(join(root, nextPackage.bin.deviceforge));
    await assert.rejects(writeDistributionMetadata({ root }), /ENOENT/);
  }));

test('prepack 校验真实运行摘要后刷新清单，失败时不更新旧资料', async () =>
  fixture(async (root) => {
    await put(root, 'runtime/bin/backend', '受控后端字节');
    await put(root, 'runtime/bin/validator', '受控校验器字节');
    await put(root, 'runtime/web/index.html', '<html>夹具</html>');
    await put(
      root,
      'runtime/web/assets/plugin-host.js',
      'createFrontendRuntime createNamedSlotAdapter',
    );
    const current = {
      ...runtimeManifest,
      platforms: [
        {
          platform: process.platform,
          arch: process.arch,
          backend: 'bin/backend',
          validator: 'bin/validator',
          sha256: await sha256(join(root, 'runtime/bin/backend')),
          validator_sha256: await sha256(join(root, 'runtime/bin/validator')),
        },
      ],
    };
    await put(root, 'runtime/manifest.json', current);
    await put(root, 'runtime/market.json', { version: '旧资料' });
    await verifyPackage({ root });
    const generated = JSON.parse(await readFile(join(root, 'runtime/market.json')));
    assert.equal(generated.version, packageManifest.version);
    await put(root, 'distribution.manifest.json', {
      ...configuration,
      summary: 'prepack 再次刷新简介',
    });
    await verifyPackage({ root });
    const refreshed = JSON.parse(await readFile(join(root, 'runtime/market.json')));
    assert.equal(refreshed.summary, 'prepack 再次刷新简介');
    await put(root, 'runtime/bin/backend', '摘要已损坏');
    await assert.rejects(verifyPackage({ root }), /摘要不匹配/);
    assert.deepEqual(JSON.parse(await readFile(join(root, 'runtime/market.json'))), refreshed);
  }));

test(
  '轻量 npm pack 真实成员包含 package/runtime/market.json，不包含固定源码配置',
  { timeout: 30000 },
  async () =>
    fixture(async (root) => {
      const metadata = await writeDistributionMetadata({ root });
      const npm = npmCommand();
      const { stdout } = await promisify(execFile)(
        npm.command,
        [...npm.prefix, 'pack', '--ignore-scripts', '--json', '--pack-destination', '.'],
        {
          cwd: root,
          windowsHide: true,
          timeout: 20000,
          env: {
            ...process.env,
            npm_config_cache: join(testRoot, 'npm-cache'),
            TEMP: testRoot,
            TMP: testRoot,
            TMPDIR: testRoot,
          },
        },
      );
      const [packed] = JSON.parse(stdout);
      const members = await archiveMembers(join(root, packed.filename), 'tgz');
      assert.deepEqual(JSON.parse(members.get('package/runtime/market.json')), metadata);
      assert.equal(JSON.parse(members.get('package/package.json')).version, metadata.version);
      assert.ok(members.has(`package/${metadata.details.entrypoint}`));
      assert.ok(!members.has('package/distribution.manifest.json'));
    }),
);
