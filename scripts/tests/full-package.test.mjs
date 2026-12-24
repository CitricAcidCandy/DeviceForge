import test from 'node:test';
import assert from 'node:assert/strict';
import {
  access,
  copyFile,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { inside } from '../../cli/src/paths.mjs';
import { archiveMembers, writeZip } from '../plugin-releases/archive.mjs';
import { digestBytes, jsonBytes, packRelease } from '../plugin-releases/pack.mjs';
import { measureFile } from '../plugin-releases/io.mjs';
import { assembleBundledPlugins, copyPackageSources } from '../full-package.mjs';
import { packFull, parseArguments } from '../pack-full.mjs';
import { prepareRuntime } from '../prepare-runtime.mjs';
import { resolveToolInventory } from '../plugin-releases/build-official-releases.mjs';
import { verifyOfficialReleaseReport } from '../release-report-verification.mjs';
import { withBuildDirectory } from '../build-directory.mjs';

const repository = resolve(import.meta.dirname, '../..');
const temporaryRoot = join(repository, 'artifacts/test-temp/full-package');
Object.assign(process.env, {
  TEMP: temporaryRoot,
  TMP: temporaryRoot,
  TMPDIR: temporaryRoot,
  npm_config_cache: join(temporaryRoot, 'npm-cache'),
});

async function temporary(run) {
  return withBuildDirectory(repository, join(temporaryRoot, 'workspace'), async (root) => {
    try {
      return await run(root);
    } finally {
      const target = await realpath(root);
      assert.ok(
        target !== (await realpath(temporaryRoot)) && inside(await realpath(temporaryRoot), target),
      );
      await rm(target, { recursive: true, force: true });
    }
  });
}

async function put(root, path, bytes) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), bytes);
}

async function release(
  root,
  id = 'demo',
  { withTool = false, composite = false, market = false } = {},
) {
  const component = join(root, `${id}-component.zip`);
  await writeZip(component, [
    {
      name: 'package/package.json',
      bytes: jsonBytes({
        version: '1.0.0',
        deviceforge: {
          kind: 'server',
          manifest: 'plugin.json',
          entrypoints: { 'win32-x64': { runtime: 'native', path: 'bin/demo.exe' } },
        },
      }),
    },
    {
      name: 'package/plugin.json',
      bytes: jsonBytes({
        id,
        version: '1.0.0',
        ...(id === 'ai-sdk'
          ? {
              configuration: {
                version: 1,
                schema: {
                  type: 'object',
                  properties: {
                    projects: { type: 'array' },
                    state_root: { type: 'string' },
                    codex_home: { type: 'string' },
                  },
                },
                defaults: {},
              },
            }
          : {}),
      }),
    },
    { name: 'package/bin/demo.exe', bytes: Buffer.from('单元夹具，不执行') },
  ]);
  const source = join(root, `${id}-source.json`),
    inputs = join(root, `${id}-inputs.json`);
  const dependencies = {
    format_version: 1,
    dependencies: [
      {
        id: 'runtime',
        name: '第三方工具',
        version_requirement: '^1.0.0',
        required: true,
        entries: ['main'],
        requires: [],
        discovery: [{ kind: 'environment', value: 'RUNTIME_PATH', entries: { main: '.' } }],
        sources: [
          {
            kind: 'official',
            url: 'https://example.test/runtime.bin',
            platform: 'win32-x64',
            version: '1.0.0',
            sha256: 'a'.repeat(64),
            size: 123,
            format: 'file',
            entries: { main: 'payload' },
          },
        ],
        bindings: [],
      },
    ],
  };
  await writeFile(
    source,
    jsonBytes({
      format_version: 2,
      host_api_version: 2,
      id,
      version: '1.0.0',
      name: '受控完整发布',
      description: '核对完整发行归档',
      components: [{ id, kind: 'server', version: '1.0.0', variants: [] }],
      dependencies,
    }),
  );
  const supplied = {
    components: {
      [id]: {
        file: component,
        platform: 'win32-x64',
        format: 'zip',
      },
    },
  };
  if (composite) {
    const browser = join(root, `${id}-browser.zip`);
    const browserId = `${id}-browser`;
    await writeZip(browser, [
      {
        name: 'package/package.json',
        bytes: jsonBytes({
          version: '1.0.0',
          deviceforge: { kind: 'browser', manifest: 'plugin.json' },
        }),
      },
      { name: 'package/plugin.json', bytes: jsonBytes({ id: browserId, version: '1.0.0' }) },
      { name: 'package/index.js', bytes: Buffer.from('export default {};') },
    ]);
    const declaration = JSON.parse(await readFile(source));
    declaration.components.push({ id: browserId, kind: 'browser', version: '1.0.0', variants: [] });
    await writeFile(source, jsonBytes(declaration));
    supplied.components[browserId] = { file: browser, platform: 'any', format: 'zip' };
  }
  if (withTool) {
    const file = join(root, `${id}-tool.bin`);
    await writeFile(file, '受控第三方工具字节，不执行');
    supplied.dependencies = {
      runtime: {
        file,
        platform: 'win32-x64',
        version: '1.0.0',
        format: 'file',
        entries: { main: 'payload' },
      },
    };
  }
  await writeFile(inputs, jsonBytes(supplied));
  const report = await packRelease({
    source,
    inputs,
    destination: join(root, `${id}-release`),
    platform: 'win32-x64',
  });
  if (market) {
    const directory = dirname(report.archive);
    await writeFile(
      join(directory, 'market.json'),
      jsonBytes({
        metadata_version: 1,
        kind: 'plugin',
        id,
        version: '1.0.0',
        name: '市场单元夹具',
        summary: '完整包',
        description: '元数据校验',
        applies_to: ['deviceforge'],
        supports_mcp: 'none',
        supports_agent: false,
        restart_policy: 'none',
      }),
    );
    const members = await archiveMembers(report.archive, 'zip');
    members.set('market.json', await readFile(join(directory, 'market.json')));
    await rm(report.archive);
    await writeZip(
      report.archive,
      [...members].map(([name, bytes]) => ({ name, bytes })),
    );
    Object.assign(report, await measureFile(report.archive));
  }
  return report;
}

async function runtime(root) {
  await put(
    root,
    'manifest.json',
    jsonBytes({
      format_version: 1,
      version: '1.0.0',
      profile: 'release',
      platforms: [{ platform: 'win32', arch: 'x64' }],
    }),
  );
}

async function fixtureRelease(root) {
  const inputs = join(root, 'artifacts/plugin-fixtures');
  await mkdir(inputs, { recursive: true });
  return release(inputs);
}

async function batch(root, reports) {
  for (const directory of [
    'backend/crates',
    'backend/plugins',
    'frontend/plugins',
    'frontend/src',
    'frontend/scripts',
    'examples/browser-debugger/src',
    'cli/src',
    'scripts',
    'resource-server/src',
  ])
    await mkdir(join(root, directory), { recursive: true });
  for (const path of [
    'package-lock.json',
    'backend/Cargo.lock',
    'backend/Cargo.toml',
    'frontend/package.json',
    'frontend/package-lock.json',
    'frontend/vite.config.ts',
    'resource-server/Cargo.toml',
    'resource-server/Cargo.lock',
  ])
    await put(root, path, '单元源码基线');
  const native = reports.map((report) => ({
    ...report,
    components: [{ id: report.id, kind: 'server', version: report.version }],
  }));
  const source = { native: [], browser: [] };
  const issued = {
    format_version: 1,
    complete: true,
    platform: 'win32-x64',
    reports: native,
    excluded_plugins: [],
    components: native.flatMap((report) => report.components),
    source_revision: '',
  };
  for (const report of native) {
    const file = join(root, 'artifacts/native-inputs', `${report.id}.tgz`);
    await put(root, relativePathForTest(root, file), '原生输入单元夹具');
    source.native.push({
      id: report.id,
      version: report.version,
      archive: file,
      ...(await measureFile(file)),
    });
  }
  issued.source_revision = digestBytes(jsonBytes(source));
  const { releaseSourceBaseline } = await import('../plugin-releases/source-baseline.mjs');
  issued.source_baseline = await releaseSourceBaseline(root);
  await put(
    root,
    'artifacts/build-cache/server-plugins/build-report.json',
    jsonBytes({ complete: true, platform: 'win32-x64', native_components: source.native }),
  );
  await put(
    root,
    'artifacts/build-cache/browser-plugins/build-report.json',
    jsonBytes({ sources: source.browser }),
  );
  await put(root, 'artifacts/plugins/build-report.json', jsonBytes(issued));
  return issued;
}

function relativePathForTest(root, path) {
  return path.slice(root.length + 1);
}

async function sourcePackage(root) {
  const pkg = {
    name: '@deviceforge/cli',
    version: '1.0.0',
    type: 'module',
    bin: { deviceforge: 'cli/bin/deviceforge.mjs' },
    files: [
      'cli/src',
      'cli/bin',
      'scripts/plugin-releases/archive*.mjs',
      'runtime',
      'README.md',
      '!**/.codegraph/**',
      '!**/.vscode/**',
      '!**/.workbuddy/**',
    ],
    scripts: { prepack: 'node scripts/verify-package.mjs' },
  };
  await put(root, 'package.json', jsonBytes(pkg));
  await put(root, 'cli/bin/deviceforge.mjs', 'console.log("单元夹具");');
  await put(
    root,
    'distribution.manifest.json',
    await readFile(join(repository, 'distribution.manifest.json')),
  );
  await put(
    root,
    'scripts/distribution-metadata.mjs',
    await readFile(join(repository, 'scripts/distribution-metadata.mjs')),
  );
  await put(root, 'README.md', '单元夹具');
  await put(root, 'cli/src/new-module.mjs', 'export const value = 1;');
  await put(root, 'scripts/plugin-releases/archive-extra.mjs', 'export {};');
  await put(
    root,
    'scripts/verify-package.mjs',
    "import { writeFile } from 'node:fs/promises'; await writeFile(new URL('../prepack-ran', import.meta.url), '门禁已执行');",
  );
  await put(root, 'runtime/previous-user-state', '历史运行目录不复制');
  await put(root, 'private-not-in-files.txt', '不可发行');
  return pkg;
}

test('构包参数接受工具库存、排除插件及输出目录，拒绝重复与缺值', () => {
  assert.deepEqual(parseArguments([]), {});
  assert.deepEqual(parseArguments(['--tool-inventory', 'stock.json']), { inventory: 'stock.json' });
  assert.deepEqual(
    parseArguments([
      '--exclude-plugin',
      'ai-assistant',
      '--exclude-plugin',
      'echo',
      '--output-dir',
      'G:/发行',
    ]),
    { exclude: ['ai-assistant', 'echo'], outputDirectory: 'G:/发行' },
  );
  for (const args of [
    ['--debug'],
    ['--tool-inventory'],
    ['--tool-inventory', '--help'],
    ['--tool-inventory', 'a', '--tool-inventory', 'b'],
    ['--exclude-plugin', 'demo', '--exclude-plugin', 'demo'],
    ['--exclude-plugin', '../demo'],
    ['--output-dir', 'a', '--output-dir', 'b'],
  ])
    assert.throws(() => parseArguments(args), /参数/);
});

test('不支持的平台在创建目录或调用构建前拒绝', async () =>
  temporary(async (root) => {
    for (const [platform, arch] of [
      ['linux', 'x64'],
      ['win32', 'arm64'],
    ]) {
      await assert.rejects(packFull({ root, platform, arch }), /仅支持 win32-x64/);
    }
    assert.deepEqual(await readdir(root), []);
  }));

test('工具库存默认全空，显式库存严格要求再分发确认与目标平台', async () =>
  temporary(async (root) => {
    assert.deepEqual(await resolveToolInventory(undefined), {
      format_version: 1,
      platform: 'win32-x64',
      tools: {},
    });
    const path = join(root, 'stock.json');
    for (const redistribution_ready of [undefined, false, 'true', 1]) {
      await writeFile(
        path,
        jsonBytes({ format_version: 1, platform: 'win32-x64', tools: {}, redistribution_ready }),
      );
      await assert.rejects(resolveToolInventory(path), /redistribution_ready/);
    }
    await writeFile(
      path,
      jsonBytes({
        format_version: 1,
        platform: 'linux-x64',
        tools: {},
        redistribution_ready: true,
      }),
    );
    await assert.rejects(resolveToolInventory(path), /平台/);
    const stock = {
      format_version: 1,
      platform: 'win32-x64',
      tools: {},
      redistribution_ready: true,
    };
    await writeFile(path, jsonBytes(stock));
    assert.deepEqual(await resolveToolInventory(path), stock);
  }));

test('完整发布复制后索引与运行清单一致，源 ZIP 保留', async () =>
  temporary(async (root) => {
    const report = await release(root),
      destination = join(root, 'runtime');
    await runtime(destination);
    const index = await assembleBundledPlugins({ runtime: destination, releases: [report] });
    assert.deepEqual(index, {
      format_version: 1,
      plugins: [
        {
          id: report.id,
          version: report.version,
          revision: report.revision,
          path: 'plugins/demo.zip',
          size: report.size,
          sha256: report.sha256,
          components: [{ id: 'demo', kind: 'server', version: '1.0.0' }],
        },
      ],
    });
    assert.deepEqual(JSON.parse(await readFile(join(destination, 'bundled-plugins.json'))), index);
    assert.equal(
      JSON.parse(await readFile(join(destination, 'manifest.json'))).bundled_plugins,
      'bundled-plugins.json',
    );
    assert.deepEqual(
      await measureFile(join(destination, 'plugins/demo.zip')),
      await measureFile(report.archive),
    );
    assert.ok(await access(report.archive).then(() => true));
  }));

test('重复身份与报告身份不符在写入索引前拒绝', async () =>
  temporary(async (root) => {
    const report = await release(root),
      destination = join(root, 'runtime');
    await runtime(destination);
    for (const releases of [
      [report, report],
      [{ ...report, id: 'other' }],
      [{ ...report, version: '2.0.0' }],
      [{ ...report, platform: 'linux-x64' }],
      [{ ...report, size: report.size + 1 }],
      [{ ...report, sha256: 'a'.repeat(64) }],
      [{ ...report, revision: 'a'.repeat(64) }],
    ]) {
      await assert.rejects(assembleBundledPlugins({ runtime: destination, releases }));
      await assert.rejects(access(join(destination, 'bundled-plugins.json')), { code: 'ENOENT' });
    }
  }));

test('复合插件保留浏览器和服务器归属，允许已校验市场文件但拒绝任意附加成员', async () =>
  temporary(async (root) => {
    const report = await release(root, 'composite', { composite: true, market: true });
    const destination = join(root, 'runtime');
    await runtime(destination);
    const index = await assembleBundledPlugins({ runtime: destination, releases: [report] });
    assert.deepEqual(index.plugins[0].components, [
      { id: 'composite', kind: 'server', version: '1.0.0' },
      { id: 'composite-browser', kind: 'browser', version: '1.0.0' },
    ]);
    const members = await archiveMembers(report.archive, 'zip');
    members.set('extra.txt', Buffer.from('仍然禁止'));
    await rm(report.archive);
    await writeZip(
      report.archive,
      [...members].map(([name, bytes]) => ({ name, bytes })),
    );
    const extra = { ...report, ...(await measureFile(report.archive)) };
    const other = join(root, 'runtime-other');
    await runtime(other);
    await assert.rejects(assembleBundledPlugins({ runtime: other, releases: [extra] }), /ZIP/);
  }));

test('ZIP市场文件必须与目录一致且市场身份有效', async () =>
  temporary(async (root) => {
    const report = await release(root, 'metadata', { market: true });
    const destination = join(root, 'runtime');
    await runtime(destination);
    const members = await archiveMembers(report.archive, 'zip');
    const metadata = JSON.parse(members.get('market.json'));
    metadata.id = 'other';
    await writeFile(join(dirname(report.archive), 'market.json'), jsonBytes(metadata));
    await assert.rejects(
      assembleBundledPlugins({ runtime: destination, releases: [report] }),
      /市场元数据身份/,
    );
    metadata.id = 'metadata';
    metadata.summary = '目录和ZIP不一致';
    await writeFile(join(dirname(report.archive), 'market.json'), jsonBytes(metadata));
    await assert.rejects(
      assembleBundledPlugins({ runtime: destination, releases: [report] }),
      /ZIP/,
    );
  }));

test('目录有效但最终 ZIP 的清单、闭包或额外文件不同均拒绝', async () =>
  temporary(async (root) => {
    const report = await release(root),
      destination = join(root, 'runtime');
    await runtime(destination);
    const original = await archiveMembers(report.archive, 'zip');
    const resource = [...original.keys()].find((name) => name.startsWith('blobs/'));
    const changedManifest = JSON.parse(original.get('release.json'));
    changedManifest.name = '被替换的清单';
    const badCases = [
      new Map(
        [...original].map(([name, bytes]) => [
          name,
          name === 'release.json' ? jsonBytes(changedManifest) : bytes,
        ]),
      ),
      new Map(
        [...original].map(([name, bytes]) => [
          name,
          name === resource ? Buffer.alloc(bytes.length, 65) : bytes,
        ]),
      ),
      new Map([...original].filter(([name]) => name !== resource)),
      new Map([...original, ['extra.txt', Buffer.from('未声明')]]),
    ];
    for (let index = 0; index < badCases.length; index++) {
      const archive = join(dirname(report.archive), `wrong-${index}.zip`);
      await writeZip(
        archive,
        [...badCases[index]].map(([name, bytes]) => ({ name, bytes })),
      );
      await assert.rejects(
        assembleBundledPlugins({
          runtime: destination,
          releases: [{ ...report, archive, ...(await measureFile(archive)) }],
        }),
        /ZIP/,
      );
    }
  }));

test('缺失或损坏的发布目录闭包拒绝', async () =>
  temporary(async (root) => {
    const report = await release(root),
      destination = join(root, 'runtime');
    await runtime(destination);
    const files = await readdir(join(dirname(report.archive), 'blobs'));
    await writeFile(join(dirname(report.archive), 'blobs', files[0]), '损坏');
    await assert.rejects(
      assembleBundledPlugins({ runtime: destination, releases: [report] }),
      /摘要|大小/,
    );
  }));

test('默认保留安装器发现与下载元数据，显式工具的 v2 市场闭包也核对实际 ZIP', async () =>
  temporary(async (root) => {
    const empty = await release(root, 'without-tools');
    const manifest = JSON.parse(await readFile(join(dirname(empty.archive), 'release.json')));
    assert.equal(manifest.dependencies.dependencies[0].sources.length, 1);
    assert.equal(manifest.dependencies.dependencies[0].sources[0].kind, 'official');
    assert.equal(manifest.dependencies.dependencies[0].discovery.length, 1);
    assert.equal((await archiveMembers(empty.archive, 'zip')).size, 2);
    const report = await release(root, 'with-tools', { withTool: true });
    const destination = join(root, 'runtime');
    await runtime(destination);
    await assembleBundledPlugins({ runtime: destination, releases: [report] });
    const complete = JSON.parse(await readFile(join(dirname(report.archive), 'release.json')));
    const market = complete.dependencies.dependencies[0].sources.find(
      (item) => item.kind === 'market',
    );
    const members = await archiveMembers(report.archive, 'zip');
    assert.equal(members.size, 3);
    assert.ok(members.has(market.url));
    const archive = join(dirname(report.archive), 'without-market.zip');
    await writeZip(
      archive,
      [...members]
        .filter(([name]) => name !== market.url)
        .map(([name, bytes]) => ({ name, bytes })),
    );
    const other = join(root, 'runtime-other');
    await runtime(other);
    await assert.rejects(
      assembleBundledPlugins({
        runtime: other,
        releases: [{ ...report, archive, ...(await measureFile(archive)) }],
      }),
      /ZIP/,
    );
  }));

test('索引副本二次核对能发现复制时损坏，已有索引不会覆盖', async () =>
  temporary(async (root) => {
    const report = await release(root),
      destination = join(root, 'runtime');
    await runtime(destination);
    await assert.rejects(
      assembleBundledPlugins({
        runtime: destination,
        releases: [report],
        copy: async (source, target) => {
          await copyFile(source, target);
          await writeFile(target, '复制损坏');
        },
      }),
      /摘要|大小/,
    );
    await assert.rejects(access(join(destination, 'bundled-plugins.json')), { code: 'ENOENT' });
    const second = join(root, 'runtime-second');
    await runtime(second);
    await put(second, 'bundled-plugins.json', '已有索引');
    await assert.rejects(assembleBundledPlugins({ runtime: second, releases: [report] }));
    assert.equal(await readFile(join(second, 'bundled-plugins.json'), 'utf8'), '已有索引');
  }));

test('源码复制遵守 files 和通配符，保留官方身份并补齐 prepack 文件', async () =>
  temporary(async (root) => {
    const source = join(root, 'source'),
      destination = join(root, 'package');
    const pkg = await sourcePackage(source);
    const excluded = ['.codegraph', '.vscode', '.workbuddy'].map((name) => `cli/src/${name}`);
    for (const path of excluded) await put(source, `${path}/local.json`, '{}');
    await copyPackageSources(source, destination);
    assert.deepEqual(JSON.parse(await readFile(join(destination, 'package.json'))), pkg);
    for (const path of [
      'cli/src/new-module.mjs',
      'scripts/plugin-releases/archive-extra.mjs',
      'scripts/verify-package.mjs',
      'scripts/distribution-metadata.mjs',
      'distribution.manifest.json',
    ])
      await access(join(destination, path));
    for (const path of [...excluded, 'runtime', 'private-not-in-files.txt'])
      await assert.rejects(access(join(destination, path)), { code: 'ENOENT' });
  }));

test('完整构包真实执行 npm prepack，两轮固定覆盖且清除旧文件', async () =>
  temporary(async (root) => {
    await sourcePackage(root);
    const report = await fixtureRelease(root),
      calls = [];
    const dependencies = {
      prepareRuntime: async (options) => {
        calls.push(['runtime', options]);
        await runtime(options.destination);
        await put(options.destination, 'market.json', jsonBytes({ version: '旧版本资料' }));
      },
      buildOfficialPluginReleases: async (options) => {
        calls.push(['plugins', options]);
        assert.deepEqual(options.exclude, ['ai-assistant', 'ai-sdk']);
        return batch(root, [report]);
      },
    };
    const first = await packFull({ root }, dependencies);
    await put(first.directory, 'npm/stale-old-version.tgz', '旧版本包');
    await put(first.packageRoot, 'cli/src/deleted-source.mjs', '旧源码');
    await put(root, 'artifacts/npm-cache/keep-cache', '可复用缓存');
    const configuration = JSON.parse(await readFile(join(root, 'distribution.manifest.json')));
    await put(
      root,
      'distribution.manifest.json',
      jsonBytes({ ...configuration, summary: '本轮更新的发行简介' }),
    );
    const second = await packFull({ root }, dependencies);
    assert.equal(first.directory, second.directory);
    assert.equal(
      await readFile(join(root, 'artifacts/npm-cache/keep-cache'), 'utf8'),
      '可复用缓存',
    );
    assert.deepEqual((await readdir(join(root, 'artifacts'))).sort(), [
      'build-cache',
      'full-package',
      'native-inputs',
      'npm-cache',
      'plugin-fixtures',
      'plugins',
    ]);
    await assert.rejects(access(join(second.directory, 'npm/stale-old-version.tgz')), {
      code: 'ENOENT',
    });
    await assert.rejects(access(join(second.packageRoot, 'cli/src/deleted-source.mjs')), {
      code: 'ENOENT',
    });
    for (const result of [first, second]) {
      assert.ok(inside(join(root, 'artifacts'), result.directory));
      assert.equal(result.directory, join(root, 'artifacts/full-package'));
      assert.ok(inside(result.directory, result.archive));
      const members = await archiveMembers(result.archive, 'tgz');
      assert.ok(members.has('package/runtime/plugins/demo.zip'));
      const market = JSON.parse(members.get('package/runtime/market.json'));
      assert.equal(market.id, 'device_forge');
      assert.equal(market.version, '1.0.0');
      assert.equal(market.summary, '本轮更新的发行简介');
      assert.equal(market.details.entrypoint, 'cli/bin/deviceforge.mjs');
      assert.ok(!members.has('package/distribution.manifest.json'));
      assert.ok(members.has('package/cli/src/new-module.mjs'));
      assert.ok(members.has('package/scripts/plugin-releases/archive-extra.mjs'));
      assert.equal(JSON.parse(members.get('package/package.json')).name, '@deviceforge/cli');
      assert.equal(await readFile(join(result.packageRoot, 'prepack-ran'), 'utf8'), '门禁已执行');
      assert.ok(!members.has('package/runtime/previous-user-state'));
    }
    assert.equal(calls.length, 4);
    assert.ok(calls.every(([, options]) => options.root === root));
    assert.ok(
      calls
        .filter(([kind]) => kind === 'runtime')
        .every(([, options]) => options.target === 'x86_64-pc-windows-msvc'),
    );
    assert.ok(
      calls
        .filter(([kind]) => kind === 'runtime')
        .every(([, options]) => options.isolatedFrontend === true),
    );
    assert.equal(
      await readFile(join(root, 'runtime/previous-user-state'), 'utf8'),
      '历史运行目录不复制',
    );
  }));

test('显式完整发行目录必须在 artifacts 内，不能清理源码或外部目录', async () =>
  temporary(async (root) => {
    await put(root, 'source/keep', '保留');
    for (const outputDirectory of [
      join(root, 'source'),
      join(root, 'artifacts'),
      join(root, 'artifacts/build-cache'),
      join(root, 'artifacts/npm-cache/full'),
    ])
      await assert.rejects(packFull({ root, outputDirectory }), /artifacts/);
    assert.equal(await readFile(join(root, 'source/keep'), 'utf8'), '保留');
  }));

test('排除插件传入构建器并写入完整发行报告', async () =>
  temporary(async (root) => {
    await sourcePackage(root);
    const report = await fixtureRelease(root);
    const result = await packFull(
      { root, exclude: ['ai-assistant', 'echo'] },
      {
        prepareRuntime: (options) => runtime(options.destination),
        buildOfficialPluginReleases: async (options) => {
          assert.deepEqual(options.exclude, ['ai-assistant', 'ai-sdk', 'echo']);
          return batch(root, [report]);
        },
        execute: async (_command, _args, options) => {
          const output = JSON.parse(await readFile(join(options.cwd, 'package.json')));
          const archive = join(options.cwd, '../npm', 'unit.tgz');
          await writeFile(archive, '受控npm输出，不是可执行包');
          return {
            stdout: JSON.stringify([
              {
                name: output.name,
                version: output.version,
                filename: 'unit.tgz',
                size: (await measureFile(archive)).size,
              },
            ]),
            stderr: '',
          };
        },
      },
    );
    assert.deepEqual(result.excluded_plugins, ['ai-assistant', 'ai-sdk', 'echo']);
    assert.deepEqual(
      result.plugins.map((plugin) => plugin.id),
      ['demo'],
    );
  }));

test('prepack 门禁失败时构包失败，不生成 TGZ且恢复进程环境', async () =>
  temporary(async (root) => {
    await sourcePackage(root);
    await put(root, 'scripts/verify-package.mjs', "throw new Error('受控门禁拒绝');");
    const report = await fixtureRelease(root),
      previous = process.env.TEMP;
    await assert.rejects(
      packFull(
        { root },
        {
          prepareRuntime: (options) => runtime(options.destination),
          buildOfficialPluginReleases: async () => batch(root, [report]),
        },
      ),
      /受控门禁拒绝/,
    );
    await assert.rejects(access(join(root, 'artifacts/full-package/npm')), { code: 'ENOENT' });
    await assert.rejects(access(join(root, 'artifacts/full-package.staging')), { code: 'ENOENT' });
    await assert.rejects(access(join(root, 'artifacts/.full-package.lock')), { code: 'ENOENT' });
    assert.equal(process.env.TEMP, previous);
  }));

test('本批统一发布结果可复用且剔除默认AI项，后续失败保留旧包', async () =>
  temporary(async (root) => {
    await sourcePackage(root);
    const inputs = join(root, 'artifacts/plugin-fixtures');
    await mkdir(inputs, { recursive: true });
    const report = await release(inputs);
    const ai = await release(inputs, 'ai-sdk');
    const releaseReport = await batch(root, [report, ai]);
    const dependencies = {
      releaseReport,
      prepareRuntime: (options) => runtime(options.destination),
      buildOfficialPluginReleases: () => assert.fail('不得重复构建'),
      execute: async (_command, args, options) => {
        const archive = join(args[args.indexOf('--pack-destination') + 1], 'unit.tgz');
        await writeFile(archive, '上次成功包');
        return {
          stdout: JSON.stringify([
            {
              name: '@deviceforge/cli',
              version: '1.0.0',
              filename: 'unit.tgz',
              size: (await measureFile(archive)).size,
            },
          ]),
          stderr: '',
        };
      },
    };
    const result = await packFull({ root }, dependencies);
    assert.deepEqual(
      result.plugins.map((plugin) => plugin.id),
      ['demo'],
    );
    assert.equal(await readFile(result.archive, 'utf8'), '上次成功包');
    await assert.rejects(
      packFull(
        { root },
        {
          ...dependencies,
          prepareRuntime: () => {
            throw new Error('新运行包失败');
          },
        },
      ),
      /新运行包失败/,
    );
    assert.equal(await readFile(result.archive, 'utf8'), '上次成功包');
    assert.deepEqual(
      JSON.parse(await readFile(join(result.directory, 'full-package-report.json'))),
      result,
    );
    const tampered = structuredClone(releaseReport);
    tampered.source_revision = 'a'.repeat(64);
    await assert.rejects(
      packFull({ root }, { ...dependencies, releaseReport: tampered }),
      /回执不一致/,
    );
    await put(root, 'artifacts/plugins/build-report.json', jsonBytes(tampered));
    await assert.rejects(verifyOfficialReleaseReport(root, tampered), /source_revision/);
    await put(root, 'artifacts/plugins/build-report.json', jsonBytes(releaseReport));
    await writeFile(join(root, 'scripts/changed.mjs'), '封包中源码变更');
    await assert.rejects(packFull({ root }, dependencies), /发行源码发生变化/);
    await rm(join(root, 'scripts/changed.mjs'));
    await assert.rejects(
      packFull(
        { root },
        {
          ...dependencies,
          execute: async (...args) => {
            const packed = await dependencies.execute(...args);
            await writeFile(join(root, 'scripts/during-pack.mjs'), '封包期间并行变化');
            return packed;
          },
        },
      ),
      /发行源码发生变化/,
    );
    await rm(join(root, 'scripts/during-pack.mjs'));
    assert.equal(await readFile(result.archive, 'utf8'), '上次成功包');
    await put(root, 'backend/crates/changed.rs', '并行源码变更');
    await assert.rejects(packFull({ root }, dependencies), /发行源码发生变化/);
    await rm(join(root, 'backend/crates/changed.rs'));
    await writeFile(ai.archive, '已排除的AI归档也不能篡改');
    await assert.rejects(packFull({ root }, dependencies), /ZIP|摘要|大小/);
    assert.equal(await readFile(result.archive, 'utf8'), '上次成功包');
  }));

test('显式库存未确认时不构建、不创建 artifacts', async () =>
  temporary(async (root) => {
    const inventory = join(root, 'stock.json');
    await writeFile(inventory, jsonBytes({ format_version: 1, platform: 'win32-x64', tools: {} }));
    await assert.rejects(packFull({ root, inventory }), /redistribution_ready/);
    assert.deepEqual(await readdir(root), ['stock.json']);
  }));

test('宿主准备可写指定目标，原运行目录保留且默认构建 release', async () =>
  temporary(async (root) => {
    await sourcePackage(root);
    await put(root, 'runtime/keep', '保留');
    await put(root, 'frontend/dist/index.html', '夹具');
    const suffix = process.platform === 'win32' ? '.exe' : '';
    const target = 'x86_64-pc-windows-msvc';
    for (const name of ['apk-server', 'validate-plugin'])
      await put(root, `artifacts/build-cache/backend/${target}/release/${name}${suffix}`, '夹具');
    const calls = [],
      destination = join(root, 'artifacts/full-package-unit/package/runtime');
    await prepareRuntime({
      root,
      target,
      destination,
      stagingRoot: join(root, 'artifacts/full-package-unit/staging'),
      isolatedFrontend: false,
      execute: (command, args) => calls.push([command, args]),
    });
    const manifest = JSON.parse(await readFile(join(destination, 'manifest.json')));
    assert.equal(manifest.profile, 'release');
    const market = JSON.parse(await readFile(join(destination, 'market.json')));
    assert.equal(market.version, manifest.version);
    assert.equal(market.details.package_name, '@deviceforge/cli');
    assert.ok(calls[0][1].includes('--release'));
    assert.equal(calls.length, 2);
    assert.equal(await readFile(join(root, 'runtime/keep'), 'utf8'), '保留');
  }));

test('显式 Rust 目标用于宿主构建和运行包复制，不回退到旧默认产物', async () =>
  temporary(async (root) => {
    const target = 'x86_64-pc-windows-msvc';
    await sourcePackage(root);
    await put(root, 'frontend/dist/index.html', '夹具');
    const suffix = process.platform === 'win32' ? '.exe' : '';
    for (const name of ['apk-server', 'validate-plugin']) {
      await put(
        root,
        `artifacts/build-cache/backend/${target}/release/${name}${suffix}`,
        '目标产物',
      );
      await put(root, `backend/target/release/${name}${suffix}`, '旧默认产物');
    }
    const calls = [],
      destination = join(root, 'artifacts/unit/runtime');
    await prepareRuntime({
      root,
      target,
      destination,
      stagingRoot: join(root, 'artifacts/unit/staging'),
      isolatedFrontend: false,
      execute: (command, args) => calls.push([command, args]),
    });
    const targetIndex = calls[0][1].indexOf('--target');
    assert.ok(targetIndex > 0);
    assert.equal(calls[0][1][targetIndex + 1], target);
    assert.equal(
      await readFile(
        join(destination, `${process.platform}-${process.arch}/apk-server${suffix}`),
        'utf8',
      ),
      '目标产物',
    );
  }));

test('完整发行使用独占前端副本安装依赖并复制新输出，开发目录保持原字节', async () =>
  temporary(async (root) => {
    await sourcePackage(root);
    await put(root, 'package-lock.json', '{}');
    await put(root, 'frontend/package.json', '{}');
    await mkdir(join(root, 'frontend/plugins'), { recursive: true });
    await put(root, 'frontend/src/main.ts', '当前源码');
    await put(root, 'frontend/dist/index.html', '原前端输出');
    await put(root, 'frontend/node_modules/binding.node', '开发占用');
    await put(root, 'examples/browser-debugger/src/index.ts', '调试器源码');
    await put(root, 'cli/src/plugin-authoring/core/index.mjs', '纯规则源码');
    const suffix = process.platform === 'win32' ? '.exe' : '';
    const target = 'x86_64-pc-windows-msvc';
    for (const name of ['apk-server', 'validate-plugin'])
      await put(
        root,
        `artifacts/build-cache/backend/${target}/release/${name}${suffix}`,
        '受控入口',
      );
    const stagingRoot = join(root, 'artifacts/isolated-staging');
    const frontend = join(root, 'artifacts/build-cache/frontend-source/frontend');
    const calls = [];
    const prepare = {
      root,
      target,
      destination: join(root, 'artifacts/runtime'),
      stagingRoot,
      execute: async (_command, args, options) => {
        calls.push({ args, cwd: options.cwd });
        if (options.cwd === frontend && args.at(-1) === 'build')
          await put(frontend, 'dist/index.html', '隔离后的新构建');
      },
    };
    await prepareRuntime(prepare);
    await prepareRuntime(prepare);
    assert.equal(calls.length, 6);
    assert.equal(calls[1].cwd, join(root, 'artifacts/build-cache/frontend-source'));
    assert.ok(calls[1].args.includes('--ignore-scripts'));
    assert.deepEqual(
      calls.slice(2, 4).map((call) => call.cwd),
      [frontend, frontend],
    );
    assert.equal(
      await readFile(join(root, 'artifacts/runtime/web/index.html'), 'utf8'),
      '隔离后的新构建',
    );
    assert.equal(await readFile(join(root, 'frontend/dist/index.html'), 'utf8'), '原前端输出');
    assert.equal(
      await readFile(join(root, 'frontend/node_modules/binding.node'), 'utf8'),
      '开发占用',
    );
    assert.deepEqual(await readdir(stagingRoot), []);
  }));

test('完整发行禁止旧构建入口、无基线回执和失败后回退已有包', async () =>
  temporary(async (root) => {
    await sourcePackage(root);
    const report = await fixtureRelease(root);
    const prior = await batch(root, [report]);
    const hooks = {
      prepareRuntime: (options) => runtime(options.destination),
      execute: () => assert.fail('构建失败不得生成宿主 TGZ'),
    };
    await assert.rejects(packFull({ root }, {
      ...hooks, buildOfficialReleases: async () => prior,
    }), /禁止使用旧版插件构建入口/);
    await assert.rejects(packFull({ root }, {
      ...hooks, buildOfficialPluginReleases: async () => ({ ...prior, source_baseline: undefined }),
    }), /缺少 source_baseline/);
    await put(root, 'frontend/plugins/demo/src/dock.css', '.dock { display: flex }');
    await assert.rejects(packFull({ root }, {
      ...hooks, buildOfficialPluginReleases: async () => prior,
    }), /发行源码发生变化/);
    await assert.rejects(packFull({ root }, {
      ...hooks, buildOfficialPluginReleases: async () => { throw new Error('插件编译失败'); },
    }), /插件编译失败/);
    await assert.rejects(access(join(root, 'artifacts/full-package/npm')), { code: 'ENOENT' });
  }));
