import test from 'node:test';
import assert from 'node:assert/strict';
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { inside } from '../../cli/src/paths.mjs';
import { publishBuildFiles, withReleaseDirectory } from '../release-build-safety.mjs';
import { buildResourceServer } from '../build-resource-server.mjs';

async function fixture(context) {
  const parent = await realpath(process.env.DEVICEFORGE_TEST_TEMP ?? tmpdir());
  const root = await mkdtemp(join(parent, 'release-safety-'));
  context.after(async () => {
    const actual = await realpath(root);
    assert.ok(actual !== parent && inside(parent, actual));
    await rm(actual, { recursive: true, force: true });
  });
  return root;
}

test('固定完整包构建失败保留上次成功产物并释放互斥', async (context) => {
  const root = await fixture(context);
  const destination = join(root, 'artifacts/full-package');
  await withReleaseDirectory(root, destination, (staging) =>
    writeFile(join(staging, 'version'), '旧版本'),
  );
  await assert.rejects(
    withReleaseDirectory(root, destination, async (staging) => {
      await writeFile(join(staging, 'version'), '不完整');
      throw new Error('受控失败');
    }),
    /受控失败/,
  );
  assert.equal(await readFile(join(destination, 'version'), 'utf8'), '旧版本');
  assert.deepEqual(await readdir(join(root, 'artifacts')), ['full-package']);
  await withReleaseDirectory(root, destination, (staging) =>
    writeFile(join(staging, 'new'), '新版本'),
  );
  assert.deepEqual(await readdir(destination), ['new']);
});

test('提交重命名失败恢复固定备份，不丢失旧版本', async (context) => {
  const root = await fixture(context);
  const destination = join(root, 'artifacts/full-package');
  await mkdir(destination, { recursive: true });
  await writeFile(join(destination, 'keep'), '旧包');
  await assert.rejects(
    withReleaseDirectory(
      root,
      destination,
      async (staging) => {
        await writeFile(join(staging, 'new'), '新包');
      },
      {
        move: async (source, target) => {
          if (source.endsWith('.staging')) throw new Error('提交受控失败');
          await rename(source, target);
        },
      },
    ),
    /提交受控失败/,
  );
  assert.equal(await readFile(join(destination, 'keep'), 'utf8'), '旧包');
  assert.deepEqual(await readdir(join(root, 'artifacts')), ['full-package']);
});

test('同一目标与同一暂存分别互斥，不清理在途构建', async (context) => {
  const root = await fixture(context);
  const destination = join(root, 'artifacts/full-package');
  const stagingRoot = join(root, 'artifacts/shared-staging');
  let start;
  const ready = new Promise((done) => {
    start = done;
  });
  let release;
  const wait = new Promise((done) => {
    release = done;
  });
  const first = withReleaseDirectory(
    root,
    destination,
    async (staging) => {
      await writeFile(join(staging, 'keep'), '在途');
      start();
      await wait;
    },
    { stagingRoot },
  );
  await ready;
  try {
    await assert.rejects(
      withReleaseDirectory(root, destination, () => assert.fail('不得进入')),
      /正在使用/,
    );
    await assert.rejects(
      withReleaseDirectory(root, join(root, 'artifacts/other'), () => assert.fail('不得进入'), {
        stagingRoot,
      }),
      /正在使用/,
    );
    assert.equal(await readFile(join(stagingRoot, 'keep'), 'utf8'), '在途');
  } finally {
    release();
    await first;
  }
});

test('目标或暂存链接及残留备份拒绝覆盖', async (context) => {
  const root = await fixture(context);
  const destination = join(root, 'artifacts/full-package');
  const outside = join(root, 'outside');
  await mkdir(outside);
  await writeFile(join(outside, 'keep'), '保留');
  await mkdir(join(root, 'artifacts'));
  await symlink(outside, destination, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(
    withReleaseDirectory(root, destination, () => assert.fail('不得进入')),
    /普通目录|链接/,
  );
  await rm(destination);
  await mkdir(destination);
  const staging = join(root, 'artifacts/full-package.staging');
  await symlink(outside, staging, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(
    withReleaseDirectory(root, destination, () => assert.fail('不得进入')),
    /普通目录|链接/,
  );
  await rm(staging);
  await mkdir(join(root, 'artifacts/full-package.staging.backup'));
  await assert.rejects(
    withReleaseDirectory(root, destination, () => assert.fail('不得进入')),
    /备份尚未恢复/,
  );
  assert.equal(await readFile(join(outside, 'keep'), 'utf8'), '保留');
});

test('原生插件批量提交后项冲突时回滚已提交项，保留其他目标', async (context) => {
  const root = await fixture(context);
  const destination = join(root, 'artifacts/native');
  const staging = join(root, 'artifacts/native-staging');
  await mkdir(destination, { recursive: true });
  await mkdir(join(staging, 'archives'), { recursive: true });
  await writeFile(join(destination, 'first.tgz'), '旧插件');
  await writeFile(join(destination, 'unrelated.tgz'), '其他插件');
  await mkdir(join(destination, 'second.tgz'));
  for (const name of ['first.tgz', 'second.tgz'])
    await writeFile(join(staging, 'archives', name), '新插件');
  await assert.rejects(
    publishBuildFiles(root, staging, destination, ['first.tgz', 'second.tgz']),
    /普通文件/,
  );
  assert.equal(await readFile(join(destination, 'first.tgz'), 'utf8'), '旧插件');
  assert.equal(await readFile(join(destination, 'unrelated.tgz'), 'utf8'), '其他插件');
});

test('市场构建失败恢复旧程序，编译目录仍为固定目标', async (context) => {
  const root = await fixture(context);
  const directory = join(root, 'artifacts/resource-server/release');
  const name = `deviceforge-resource-server${process.platform === 'win32' ? '.exe' : ''}`;
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, name), '旧程序');
  await assert.rejects(
    buildResourceServer({
      root,
      execute: async (_command, args) => {
        assert.equal(
          args[args.indexOf('--target-dir') + 1],
          join(root, 'artifacts/resource-server'),
        );
        await writeFile(join(directory, name), '损坏中间态');
        throw new Error('受控编译失败');
      },
    }),
    /受控编译失败/,
  );
  assert.equal(await readFile(join(directory, name), 'utf8'), '旧程序');
  await assert.rejects(access(join(root, 'artifacts/.resource-server.lock')), { code: 'ENOENT' });
});
