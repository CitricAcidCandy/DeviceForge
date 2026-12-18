import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { loadBundledPlugins } from '../src/bundled-plugins.mjs';
import { loadRuntime } from '../src/runtime.mjs';
import { inside } from '../src/paths.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function fixture(context) {
  const artifacts = await realpath(tmpdir());
  const root = await mkdtemp(join(artifacts, 'bundled-unit-'));
  context.after(async () => {
    const actual = await realpath(root);
    assert.ok(inside(await realpath(artifacts), actual) && actual !== (await realpath(artifacts)));
    await rm(actual, { recursive: true, force: true });
  });
  await mkdir(join(root, 'plugins'));
  const bytes = Buffer.from('随附插件单元夹具，完整ZIP格式由发行层检查');
  await writeFile(join(root, 'plugins/demo.zip'), bytes);
  const entry = {
    id: 'demo',
    version: '0.1.0',
    path: 'plugins/demo.zip',
    size: bytes.length,
    sha256: digest(bytes),
  };
  const save = (plugins = [entry]) =>
    writeFile(join(root, 'bundled-plugins.json'), JSON.stringify({ format_version: 1, plugins }));
  await save();
  return { root, entry, save };
}

test('普通宿主包没有随附索引时保持兼容且不读取插件', async () => {
  assert.deepEqual(await loadBundledPlugins('不存在的目录', undefined), []);
});

test('随附索引核对实际归档字节并返回受限绝对路径', async (context) => {
  const { root, entry, save } = await fixture(context);
  assert.deepEqual(await loadBundledPlugins(root, 'bundled-plugins.json'), [
    { id: 'demo', version: '0.1.0', archive: join(root, 'plugins/demo.zip') },
  ]);
  const revision = digest('release.json');
  await save([{ ...entry, revision }]);
  const [plugin] = await loadBundledPlugins(root, 'bundled-plugins.json');
  assert.equal(plugin.revision, revision);
  assert.notEqual(plugin.revision, entry.sha256);
});

test('随附索引拒绝重复身份、路径越界和错误摘要大小', async (context) => {
  const { root, entry, save } = await fixture(context);
  for (const plugins of [
    [entry, entry],
    [{ ...entry, path: '../demo.zip' }],
    [{ ...entry, sha256: '0'.repeat(64) }],
    [{ ...entry, revision: 'not-a-revision' }],
    [{ ...entry, size: entry.size + 1 }],
    [{ ...entry, id: 'builtin.demo' }],
    [{ ...entry, version: 'bad version' }],
    [entry, { ...entry, id: 'second' }],
  ]) {
    await save(plugins);
    await assert.rejects(loadBundledPlugins(root, 'bundled-plugins.json'));
  }
});

test('运行包加载贯通随附索引，损坏插件不能通过原prepack门禁', async (context) => {
  const { root, entry } = await fixture(context);
  const runtime = join(root, 'runtime');
  await mkdir(join(runtime, 'web'), { recursive: true });
  await mkdir(join(runtime, 'plugins'));
  await writeFile(join(runtime, 'web/index.html'), '<title>单元夹具</title>');
  await writeFile(join(runtime, 'host'), '宿主夹具');
  await writeFile(join(runtime, 'validator'), '校验器夹具');
  await writeFile(join(runtime, entry.path), await readFile(join(root, entry.path)));
  await writeFile(
    join(runtime, 'bundled-plugins.json'),
    await readFile(join(root, 'bundled-plugins.json')),
  );
  await writeFile(
    join(runtime, 'manifest.json'),
    JSON.stringify({
      format_version: 1,
      version: '0.1.0',
      web: 'web',
      bundled_plugins: 'bundled-plugins.json',
      platforms: [
        {
          platform: process.platform,
          arch: process.arch,
          backend: 'host',
          validator: 'validator',
          sha256: digest('宿主夹具'),
          validator_sha256: digest('校验器夹具'),
        },
      ],
    }),
  );
  assert.equal((await loadRuntime(root)).bundledPlugins[0].archive, resolve(runtime, entry.path));
  await writeFile(join(runtime, entry.path), '损坏字节');
  await assert.rejects(loadRuntime(root), /随附插件大小不符|随附插件摘要不符/);
});
