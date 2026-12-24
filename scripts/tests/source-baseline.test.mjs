import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { assertReleaseSourceBaseline, releaseSourceBaseline } from '../plugin-releases/source-baseline.mjs';

const repository = fileURLToPath(new URL('../../', import.meta.url));
const temporary = join(repository, 'artifacts/test-temp/source-baseline');
const sourceFiles = {
  'package.json': '{}', 'package-lock.json': '{}', 'backend/Cargo.lock': 'version = 3',
  'backend/Cargo.toml': '[workspace]', 'backend/crates/server/src/lib.rs': 'pub fn run() {}',
  'backend/plugins/fixture/plugin.json': '{}', 'backend/plugins/fixture/Cargo.toml': '[package]',
  'frontend/plugins/settings/src/view.tsx': 'export default null;',
  'frontend/plugins/settings/src/index.ts': 'export {};', 'frontend/plugins/settings/manifest.json': '{}',
  'frontend/package.json': '{}', 'frontend/package-lock.json': '{}', 'frontend/vite.config.ts': 'export default {};',
  'frontend/src/services/api/generated.ts': 'export interface Generated {}',
  'frontend/src/app/styles.css': '@theme { --color-brand: #123456; }',
  'frontend/src/app/view.tsx': 'export default null;', 'frontend/src/app/preset.json': '{}',
  'frontend/scripts/build-workspace-plugins.ts': 'export {};',
  'examples/browser-debugger/src/index.ts': 'export {};',
  'examples/browser-debugger/src/view.tsx': 'export default null;',
  'examples/browser-debugger/src/style.css': 'body { margin: 0; }',
  'examples/browser-debugger/package.json': '{"type":"module"}',
  'examples/browser-debugger/tsconfig.json': '{}',
  'resource-server/Cargo.toml': '[package]', 'resource-server/Cargo.lock': 'version = 3',
  'resource-server/src/main.rs': 'fn main() {}', 'cli/bin/deviceforge.mjs': 'export {};',
  'scripts/build.mjs': 'export {};', 'cli/src/plugin-authoring/pack.mjs': 'export {};',
};

async function put(root, path, content) {
  const file = join(root, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
}

async function fixture(unit, name) {
  await mkdir(temporary, { recursive: true });
  const root = join(await realpath(temporary), name);
  await mkdir(root);
  unit.after(async () => {
    assert.equal(dirname(resolve(root)), await realpath(temporary));
    assert.equal((await lstat(root)).isSymbolicLink(), false);
    assert.equal(await realpath(root), root);
    await rm(root, { recursive: true });
  });
  for (const [path, bytes] of Object.entries(sourceFiles)) await put(root, path, bytes);
  return root;
}

test('源码基线成员固定排序且摘要只由相对路径和真实字节决定，不复制源码', async (unit) => {
  const root = await fixture(unit, 'ordering');
  const baseline = await releaseSourceBaseline(root);
  assert.deepEqual(baseline.files.map((entry) => entry.path), Object.keys(sourceFiles).sort());
  assert.equal(baseline.digest, createHash('sha256').update(JSON.stringify(baseline.files)).digest('hex'));
  for (const entry of baseline.files)
    assert.equal(entry.sha256, createHash('sha256').update(await readFile(join(root, entry.path))).digest('hex'));
  assert.deepEqual(await assertReleaseSourceBaseline(root, baseline), baseline);
  const copy = await fixture(unit, 'same-content');
  assert.deepEqual(await releaseSourceBaseline(copy), baseline);
});

test('源码增删改与基线损坏均拒绝签发或复用旧批', async (unit) => {
  const root = await fixture(unit, 'changes'), baseline = await releaseSourceBaseline(root);
  await put(root, 'backend/crates/server/src/lib.rs', 'pub fn changed() {}');
  await assert.rejects(assertReleaseSourceBaseline(root, baseline), /不签发或复用旧批.*修改 backend\/crates/);
  await put(root, 'backend/crates/server/src/lib.rs', sourceFiles['backend/crates/server/src/lib.rs']);
  await put(root, 'frontend/plugins/settings/src/new.ts', 'export {};');
  await assert.rejects(assertReleaseSourceBaseline(root, baseline), /新增 frontend\/plugins/);
  await rm(join(root, 'frontend/plugins/settings/src/new.ts'));
  await rm(join(root, 'cli/src/plugin-authoring/pack.mjs'));
  await assert.rejects(assertReleaseSourceBaseline(root, baseline), /删除 cli\/src/);
  await assert.rejects(assertReleaseSourceBaseline(root, undefined), /缺少有效源码基线/);
  await assert.rejects(assertReleaseSourceBaseline(root, { ...baseline, digest: '0'.repeat(64) }), /摘要不符/);
  await assert.rejects(assertReleaseSourceBaseline(root, { ...baseline, files: [...baseline.files].reverse() }), /未排序/);
});

test('源码扫描剪枝排除产物依赖文档测试和无关扩展，不进入巨大target', async (unit) => {
  const root = await fixture(unit, 'exclusions'), baseline = await releaseSourceBaseline(root);
  for (const prefix of ['backend/crates/fixture', 'backend/plugins/fixture', 'frontend/plugins/settings', 'scripts', 'cli/src']) {
    for (const excluded of ['target', 'artifacts', 'node_modules', 'dist', 'docs', 'tests', '.git', '.codegraph', '.vscode', '.workbuddy'])
      await put(root, `${prefix}/${excluded}/nested/ignore.mjs`, '不得读入');
  }
  await put(root, 'scripts/notes.md', '非源码范围');
  await put(root, 'cli/src/types.d.ts', 'export {};');
  const outside = join(root, 'artifacts/outside');
  await mkdir(outside, { recursive: true });
  const trap = join(root, 'backend/crates/fixture/target/unreachable');
  await symlink(outside, trap, process.platform === 'win32' ? 'junction' : 'dir');
  try { assert.deepEqual(await assertReleaseSourceBaseline(root, baseline), baseline); }
  finally { await rm(trap); }
});

test('扫描范围中的目录链接及源根链接明确拒绝，链接目标不读取或修改', async (unit) => {
  const root = await fixture(unit, 'links'), outside = join(root, 'artifacts/outside');
  await put(outside, 'keep.rs', '目标必须保留');
  const link = join(root, 'backend/plugins/linked');
  await symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
  try { await assert.rejects(releaseSourceBaseline(root), /拒绝链接/); }
  finally { await rm(link); }
  assert.equal(await readFile(join(outside, 'keep.rs'), 'utf8'), '目标必须保留');
  const linkedRoot = join(root, 'artifacts/linked-root');
  await symlink(root, linkedRoot, process.platform === 'win32' ? 'junction' : 'dir');
  try { await assert.rejects(releaseSourceBaseline(linkedRoot), /拒绝链接/); }
  finally { await rm(linkedRoot); }
});

test('必需入口删除或链接变化不能以扫描错误绕过禁止签发提示', async (unit) => {
  const root = await fixture(unit, 'missing-entry'), baseline = await releaseSourceBaseline(root);
  await rm(join(root, 'package-lock.json'));
  await assert.rejects(assertReleaseSourceBaseline(root, baseline), /无法复核.*不签发或复用旧批/);
});

test('前端生成接口主题构建入口及调试器源码变化全部拒绝混源，构建输出仍排除', async (unit) => {
  const root = await fixture(unit, 'frontend-inputs'), baseline = await releaseSourceBaseline(root);
  const paths = ['frontend/src/services/api/generated.ts', 'frontend/src/app/styles.css',
    'frontend/src/app/view.tsx', 'frontend/src/app/preset.json', 'frontend/scripts/build-workspace-plugins.ts',
    'frontend/vite.config.ts', 'frontend/package.json', 'frontend/package-lock.json',
    'frontend/plugins/settings/src/view.tsx', 'examples/browser-debugger/src/index.ts',
    'examples/browser-debugger/src/view.tsx', 'examples/browser-debugger/src/style.css'];
  for (const path of paths) {
    assert.ok(baseline.files.some((entry) => entry.path === path), `源码基线缺少 ${path}`);
    await put(root, path, `${sourceFiles[path]}\n`);
    await assert.rejects(assertReleaseSourceBaseline(root, baseline), (error) =>
      error.message.includes('不签发或复用旧批') && error.message.includes(`修改 ${path}`));
    await put(root, path, sourceFiles[path]);
  }
  await put(root, 'frontend/src/app/extra.css', ':root { color: red; }');
  await assert.rejects(assertReleaseSourceBaseline(root, baseline), /新增 frontend\/src\/app\/extra.css/);
  await rm(join(root, 'frontend/src/app/extra.css'));
  for (const path of ['examples/browser-debugger/dist/index.js', 'examples/browser-debugger/dist/build.json',
    'frontend/dist/assets/index.css', 'frontend/src/docs/ignore.ts', 'frontend/scripts/tests/ignore.ts',
    'artifacts/full-package/frontend/src/app/isolated.ts', 'frontend/node_modules/ignore/package.json'])
    await put(root, path, '不属于发布源码');
  assert.deepEqual(await assertReleaseSourceBaseline(root, baseline), baseline);
});

test('CLI迁移入口资源服务EXE输入和调试器配置变更拒绝复用旧批', async (unit) => {
  const root = await fixture(unit, 'runtime-build-inputs');
  const baseline = await releaseSourceBaseline(root);
  for (const path of ['cli/bin/deviceforge.mjs', 'resource-server/src/main.rs', 'resource-server/Cargo.toml',
    'resource-server/Cargo.lock', 'examples/browser-debugger/package.json', 'examples/browser-debugger/tsconfig.json']) {
    assert.ok(baseline.files.some((entry) => entry.path === path), `源码基线缺少 ${path}`);
    await put(root, path, `${sourceFiles[path]}\n`);
    await assert.rejects(assertReleaseSourceBaseline(root, baseline), (error) =>
      error.message.includes('不签发或复用旧批') && error.message.includes(`修改 ${path}`));
    await put(root, path, sourceFiles[path]);
  }
  for (const path of ['examples/browser-debugger/vite.config.ts', 'examples/browser-debugger/package-lock.json']) {
    await put(root, path, '{}');
    await assert.rejects(assertReleaseSourceBaseline(root, baseline), (error) => error.message.includes(`新增 ${path}`));
    await rm(join(root, path));
  }
  await put(root, 'resource-server/target/release/generated.rs', '不能扫描编译输出');
  await put(root, 'examples/browser-debugger/dist/config.json', '不能扫描示例输出');
  assert.deepEqual(await assertReleaseSourceBaseline(root, baseline), baseline);
});

test('插件样式、二进制资源、原生嵌入和 SDK 包变动均阻止复用旧批', async (unit) => {
  const root = await fixture(unit, 'plugin-assets');
  for (const file of ['frontend/plugins/settings/src/dock.css', 'frontend/plugins/settings/src/icon.svg',
    'backend/plugins/fixture/src/embedded.bin', 'frontend/sdk-artifacts/sdk.tgz']) {
    await put(root, file, 'before');
    const baseline = await releaseSourceBaseline(root);
    await put(root, file, 'after');
    await assert.rejects(assertReleaseSourceBaseline(root, baseline), /发行源码发生变化/);
  }
});
