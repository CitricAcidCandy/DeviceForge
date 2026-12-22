import test from 'node:test';
import assert from 'node:assert/strict';
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { copyFrontendForRelease, installFrontendDependencies } from '../frontend-release-copy.mjs';
import { inside } from '../../cli/src/paths.mjs';

test('完整发行前端副本保留工作区依赖布局，不触碰开发依赖及构建输出', async (context) => {
  const parent = await realpath(process.env.DEVICEFORGE_TEST_TEMP ?? tmpdir());
  const root = await mkdtemp(join(parent, 'frontend-release-copy-'));
  context.after(async () => {
    const actual = await realpath(root);
    assert.ok(actual !== parent && inside(parent, actual));
    await rm(actual, { recursive: true, force: true });
  });
  for (const directory of [
    'frontend/node_modules',
    'frontend/dist',
    'frontend/src',
    'frontend/src/app/composition',
    'frontend/plugins/demo/src',
    'frontend/plugins/ai/src',
    'frontend/plugins/default-shell/src',
    'frontend/plugins/marketplace/src',
    'frontend/plugins/business-kit/src',
    'frontend/plugins/settings/src',
    'frontend/plugins/devices/src',
    'examples/browser-debugger/src',
    'cli/src/plugin-authoring/core',
  ])
    await mkdir(join(root, directory), { recursive: true });
  const files = {
    'package.json': '{"name":"@deviceforge/cli"}',
    'package-lock.json': '{}',
    'frontend/package.json': '{"dependencies":{"demo":"file:../examples/browser-debugger"}}',
    'frontend/package-lock.json': '{}',
    'frontend/vite.config.ts': `export default { input: {
      app: fileURLToPath(new URL('./index.html', import.meta.url)),
      'plugin-host': fileURLToPath(new URL('./src/app/public-runtime.ts', import.meta.url)),
      'business-harness': fileURLToPath(new URL('./scripts/harness.ts', import.meta.url)),
    }, };`,
    'frontend/node_modules/locked.node': '开发中，不能移动或删除',
    'frontend/dist/index.html': '开发旧输出',
    'frontend/src/app.ts': '当前源码',
    'frontend/src/bridge.ts': 'export { identity } from "@deviceforge/devices/model";',
    'frontend/src/app/composition/official-sources.ts': `const manifests = import.meta.glob('../../../plugins/*/manifest.json');
const entries = import.meta.glob('../../../plugins/*/src/index.ts');
export const officialSources = manifestPluginSources(manifests, entries);`,
    'frontend/plugins/demo/src/index.ts': '工作区插件',
    'frontend/plugins/ai/src/index.ts': 'AI 助手仅独立发行',
    'frontend/plugins/default-shell/src/index.ts': '启动外壳',
    'frontend/plugins/marketplace/src/index.ts': '启动市场回退',
    'frontend/plugins/marketplace/package.json': '{"dependencies":{"kit":"file:../business-kit"}}',
    'frontend/plugins/business-kit/package.json':
      '{"dependencies":{"settings":"file:../settings"}}',
    'frontend/plugins/business-kit/src/index.ts': '必要业务依赖',
    'frontend/plugins/settings/src/index.ts': '必要设置依赖',
    'frontend/plugins/settings/package.json': '{}',
    'frontend/plugins/settings/manifest.json': '{"id":"settings"}',
    'frontend/plugins/devices/package.json': '{"name":"@deviceforge/devices"}',
    'frontend/plugins/devices/src/index.ts': '宿主明确引用的公开模型',
    'examples/browser-debugger/src/index.ts': '浏览器调试器',
    'examples/browser-debugger/package.json': '{}',
    'cli/src/plugin-authoring/core/index.mjs': '公开纯规则',
  };
  for (const [path, value] of Object.entries(files)) await writeFile(join(root, path), value);
  const localDirectories = ['.codegraph', '.vscode', '.workbuddy'].map(
    (name) => `frontend/src/${name}`,
  );
  for (const directory of localDirectories) {
    await mkdir(join(root, directory));
    await writeFile(join(root, directory, 'local.json'), '{}');
  }
  const output = join(root, 'artifacts/release');
  assert.equal(await copyFrontendForRelease(root, output), join(output, 'frontend'));
  for (const path of Object.keys(files).filter(
    (path) =>
      !path.includes('node_modules') &&
      !path.includes('/dist/') &&
      path !== 'frontend/vite.config.ts' &&
      path !== 'frontend/src/app/composition/official-sources.ts' &&
      !path.startsWith('frontend/plugins/demo/') &&
      !path.startsWith('frontend/plugins/ai/'),
  ))
    assert.equal(await readFile(join(output, path), 'utf8'), files[path]);
  assert.ok(
    !(await readFile(join(output, 'frontend/vite.config.ts'), 'utf8')).includes('business-harness'),
  );
  assert.equal(
    await readFile(join(root, 'frontend/vite.config.ts'), 'utf8'),
    files['frontend/vite.config.ts'],
  );
  assert.ok(
    (
      await readFile(join(output, 'frontend/src/app/composition/official-sources.ts'), 'utf8')
    ).includes('../../../plugins/{default-shell,marketplace}/manifest.json'),
  );
  assert.ok(
    (
      await readFile(join(output, 'frontend/src/app/composition/official-sources.ts'), 'utf8')
    ).includes('bootstrapFallback: true'),
  );
  for (const path of [
    ...localDirectories,
    'frontend/node_modules',
    'frontend/dist',
    'frontend/plugins/ai',
    'frontend/plugins/demo',
  ])
    await assert.rejects(access(join(output, path)), { code: 'ENOENT' });
  assert.equal(
    await readFile(join(root, 'frontend/node_modules/locked.node'), 'utf8'),
    files['frontend/node_modules/locked.node'],
  );
  assert.equal(
    await readFile(join(root, 'frontend/plugins/ai/src/index.ts'), 'utf8'),
    files['frontend/plugins/ai/src/index.ts'],
  );
  await mkdir(join(output, 'frontend/node_modules'));
  await writeFile(join(output, 'frontend/node_modules/keep'), '独立依赖可复用');
  await writeFile(join(output, 'frontend/src/deleted.ts'), '副本旧源码');
  await writeFile(join(root, 'frontend/src/app.ts'), '更新的源码');
  await copyFrontendForRelease(root, output);
  assert.equal(await readFile(join(output, 'frontend/src/app.ts'), 'utf8'), '更新的源码');
  await assert.rejects(access(join(output, 'frontend/src/deleted.ts')), { code: 'ENOENT' });
  assert.equal(
    await readFile(join(output, 'frontend/node_modules/keep'), 'utf8'),
    '独立依赖可复用',
  );
  const calls = [];
  const execute = async (_command, args, options) => {
    calls.push({ args, cwd: options.cwd });
  };
  await installFrontendDependencies(root, output, execute, {});
  await installFrontendDependencies(root, output, execute, {});
  assert.equal(calls.length, 2);
  await writeFile(join(output, 'frontend/package-lock.json'), '{"lockfileVersion":3}');
  await installFrontendDependencies(root, output, execute, {});
  assert.equal(calls.length, 3);
  assert.equal(calls[2].cwd, join(output, 'frontend'));
  await writeFile(
    join(output, 'frontend/plugins/business-kit/package.json'),
    '{"version":"0.2.0"}',
  );
  await installFrontendDependencies(root, output, execute, {});
  assert.equal(calls.length, 5);
  await rm(join(output, '.frontend-dependencies.json'));
  let failed = true;
  const retry = async () => {
    if (failed) throw new Error('受控安装失败');
  };
  await assert.rejects(installFrontendDependencies(root, output, retry, {}), /受控安装失败/);
  failed = false;
  await installFrontendDependencies(root, output, retry, {});
  await rm(join(output, '.frontend-dependencies.json'));
  await symlink(join(root, 'package-lock.json'), join(output, '.frontend-dependencies.json'));
  await assert.rejects(installFrontendDependencies(root, output, execute, {}), /有界普通文件/);
  await rm(join(output, '.frontend-dependencies.json'));
  await assert.rejects(
    copyFrontendForRelease(root, join(root, 'frontend/release')),
    /不能放在开发前端内/,
  );
});
