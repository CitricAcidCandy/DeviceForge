import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { pack } from 'it-tar';
import { parseWorkspaceBuildArguments, releaseProjects, releaseSourceIdentity, selectReleaseProjects, unpackPublicPackage } from '../scripts/workspace-release-inputs.ts';
import { archiveInstalledSdkPackage } from '../scripts/installed-sdk-package.ts';

let temporary = '';
before(async () => { temporary = await mkdtemp(join(tmpdir(), 'deviceforge-release-inputs-')); });
after(async () => {
  assert.ok(resolve(temporary).startsWith(resolve(tmpdir()) + sep));
  await rm(temporary, { recursive: true, force: true });
});
async function project(directory: string, id: string, exports?: unknown) {
  const root = join(directory, id);
  await mkdir(join(root, 'src'), { recursive: true });
  await writeFile(join(root, 'src/index.ts'), 'export default (identity: object) => identity;\n');
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: `@fixture/${id}`, type: 'module', exports }));
  await writeFile(join(root, 'manifest.json'), JSON.stringify({ manifest_version: 1, id, version: '0.1.0',
    components: [{ kind: 'browser', files: ['dist'], entrypoints: { any: { runtime: 'browser', path: 'dist/index.js' } } }] }));
  return root;
}
async function archive(name: string, entries: readonly (readonly [string, string])[]) {
  const chunks: Uint8Array[] = [];
  for await (const chunk of pack()(entries.map(([path, content]) => {
    const body = Buffer.from(content);
    return { header: { name: path, size: body.length }, body };
  }))) chunks.push(chunk);
  const path = join(temporary, `${name}.tgz`);
  await writeFile(path, gzipSync(Buffer.concat(chunks)));
  return path;
}

test('发行从真实清单动态发现源入口，新增来源不需宿主数组', async () => {
  const root = join(temporary, 'sources');
  await project(root, 'second', { '.': { development: './src/index.ts' } });
  await project(root, 'first', { '.': './src/index.ts' });
  const fallback = await project(root, 'third');
  const projects = await releaseProjects(root);
  assert.deepEqual(projects.map((value) => value.id), ['first', 'second', 'third']);
  assert.equal(projects[2]?.entry, join(fallback, 'src/index.ts'));
  await project(root, 'fourth');
  assert.equal((await releaseProjects(root)).length, 4);
});

test('发行拒绝空目录和越界入口，不用宿主文件补齐', async () => {
  const root = join(temporary, 'invalid');
  await mkdir(root);
  await assert.rejects(releaseProjects(root), /不能为空/);
  await project(root, 'invalid', { '.': '../outside.ts' });
  await assert.rejects(releaseProjects(root), /自身工程内部/);
});

test('统一发行器按浏览器ID筛选且保持发现顺序，拒绝重复和未知ID', async () => {
  const root = join(temporary, 'selected');
  await project(root, 'ai-assistant');
  await project(root, 'settings');
  await project(root, 'marketplace');
  const projects = await releaseProjects(root);
  const selected = selectReleaseProjects(projects, ['settings', 'marketplace']);
  assert.deepEqual(selected.map((entry) => entry.id), ['marketplace', 'settings']);
  assert.equal(selectReleaseProjects(projects), projects);
  assert.deepEqual(selectReleaseProjects(projects, []), []);
  assert.throws(() => selectReleaseProjects(projects, ['settings', 'settings']), /不重复/);
  assert.throws(() => selectReleaseProjects(projects, ['unknown']), /已发现/);
});

test('CLI支持固定输出与逗号selected参数，不把筛选值误作输出', () => {
  assert.deepEqual(parseWorkspaceBuildArguments(['artifacts/build-cache/browser-plugins', '--selected', 'settings,marketplace', '--resume']), {
    output: 'artifacts/build-cache/browser-plugins', selected: ['settings', 'marketplace'], resume: true, adoptCurrentInputs: false,
  });
  assert.deepEqual(parseWorkspaceBuildArguments(['--resume']), {
    output: undefined, selected: undefined, resume: true, adoptCurrentInputs: false,
  });
  for (const arguments_ of [['--selected'], ['--selected', ''], ['--selected', 'settings,'],
    ['--selected', 'settings,settings'], ['--selected', '--resume'], ['--unknown'], ['one', 'two'],
    ['--selected', 'settings', '--selected', 'marketplace']])
    assert.throws(() => parseWorkspaceBuildArguments(arguments_));
});

test('筛选帮助示例使用原始manifest ID而不是目录或复合发布ID', async () => {
  const root = join(temporary, 'manifest-selected');
  const settings = await project(root, 'settings'), marketplace = await project(root, 'marketplace');
  for (const [directory, id] of [[settings, 'deviceforge_settings'], [marketplace, 'deviceforge_marketplace']] as const) {
    const path = join(directory, 'manifest.json');
    const manifest = JSON.parse(await readFile(path, 'utf8'));
    await writeFile(path, JSON.stringify({ ...manifest, id }));
  }
  const projects = await releaseProjects(root);
  const options = parseWorkspaceBuildArguments(['--selected', 'deviceforge_settings,deviceforge_marketplace']);
  assert.deepEqual(selectReleaseProjects(projects, options.selected).map((entry) => entry.id),
    ['deviceforge_marketplace', 'deviceforge_settings']);
  assert.throws(() => selectReleaseProjects(projects, ['settings']), /已发现/);
  assert.throws(() => parseWorkspaceBuildArguments(['--unknown']), /deviceforge_settings,deviceforge_marketplace/);
});

test('真实公开 SDK 归档解出实际运行与声明出口，拒绝覆盖', async () => {
  const root = join(temporary, 'sdk');
  const sdk = await archiveInstalledSdkPackage(resolve(import.meta.dirname, '..'), 'sdk', join(temporary, 'archives'));
  const result = await unpackPublicPackage(sdk.archive, root);
  assert.equal(result.name, '@deviceforge/plugin-sdk');
  assert.equal(result.imports['@deviceforge/plugin-sdk'], join(root, 'lib/index.js'));
  assert.equal(result.declarations['@deviceforge/plugin-sdk'], join(root, 'lib/index.d.ts'));
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
  assert.ok((await readFile(result.imports['@deviceforge/plugin-sdk'] ?? '')).length > 0);
  await assert.rejects(unpackPublicPackage(result.archive, root), /EEXIST/);
});

test('公开开发包越界、重复成员及未交付出口在写盘前拒绝', async () => {
  const metadata = JSON.stringify({ name: '@fixture/library', version: '0.1.0', type: 'module',
    exports: { '.': './index.js' } });
  const samples: readonly (readonly [string, readonly (readonly [string, string])[], RegExp])[] = [
    ['escape', [['package/package.json', metadata], ['package/../escape.js', '']], /越界成员/],
    ['duplicate', [['package/package.json', metadata], ['package/index.js', ''], ['package/index.js', '']], /重复身份/],
    ['missing', [['package/package.json', metadata]], /未交付的文件/],
  ];
  for (const [name, entries, message] of samples) {
    const output = join(temporary, `unpack-${name}`);
    const file = await archive(name, entries);
    await assert.rejects(unpackPublicPackage(file, output), message);
    await assert.rejects(readFile(join(output, 'package.json')), /ENOENT/);
  }
});

test('发行源身份包含单清单与本包资源变化，不把生成产物当输入', async () => {
  const root = await project(join(temporary, 'identity'), 'source_identity');
  const before = await releaseSourceIdentity(root);
  assert.deepEqual(before.map((entry) => entry.name), ['src/index.ts', 'package.json', 'manifest.json']);
  await mkdir(join(root, 'dist'));
  await writeFile(join(root, 'dist/index.js'), 'not-source');
  assert.deepEqual(await releaseSourceIdentity(root), before);
  await writeFile(join(root, 'src/preset.json'), '{"value":1}');
  const changed = await releaseSourceIdentity(root);
  assert.notDeepEqual(changed, before);
  assert.ok(changed.some((entry) => entry.name === 'src/preset.json'));
});

test('公开开发包的名称和固定版本不能参与路径逃逸', async () => {
  for (const [name, version] of [['@fixture/package', '../../../outside'], ['../../outside', '0.1.0']]) {
    const metadata = JSON.stringify({ name, version, type: 'module', exports: { '.': './index.js' } });
    const file = await archive(`identity-${version === '0.1.0' ? 'name' : 'version'}`, [
      ['package/package.json', metadata], ['package/index.js', 'export {};'],
    ]);
    await assert.rejects(unpackPublicPackage(file, join(temporary, `invalid-${version === '0.1.0' ? 'name' : 'version'}`)), /固定身份/);
  }
});
