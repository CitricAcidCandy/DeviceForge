import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDirectory, resetBuildDirectory, withBuildDirectory } from '../build-directory.mjs';
import { buildResourceServer } from '../build-resource-server.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const fixture = process.env.DEVICEFORGE_TEST_TEMP
  ? join(process.env.DEVICEFORGE_TEST_TEMP, 'build-directory-tests')
  : join(root, 'artifacts/build-directory-tests');

test.before(async () => {
  if (process.env.DEVICEFORGE_TEST_TEMP) {
    await mkdir(fixture, { recursive: true });
  } else await resetBuildDirectory(root, fixture);
});
test.after(async () => {
  const directory = process.env.DEVICEFORGE_TEST_TEMP
    ? fixture
    : await buildDirectory(root, fixture);
  await rm(directory, { recursive: true, force: true });
});

test('固定目录覆盖移除旧产物，保留同级缓存和其他目标', async () => {
  const directory = join(fixture, 'artifacts/package');
  const cache = join(fixture, 'artifacts/cache');
  await mkdir(cache, { recursive: true });
  await writeFile(join(cache, 'keep'), '缓存');
  for (const version of ['old', 'new'])
    await withBuildDirectory(
      fixture,
      directory,
      async (output) => {
        await writeFile(join(output, version), version);
      },
      { reset: true },
    );
  assert.deepEqual(await readdir(directory), ['new']);
  assert.equal(await readFile(join(cache, 'keep'), 'utf8'), '缓存');
  await assert.rejects(access(join(fixture, 'artifacts/.package.lock')), { code: 'ENOENT' });
});

test('覆盖前拒绝工程外路径及 artifacts 根目录', async () => {
  const outside = join(fixture, 'outside');
  await mkdir(outside);
  await writeFile(join(outside, 'keep'), '保留');
  const directories = [outside, join(fixture, 'artifacts')];
  if (process.platform === 'win32') directories.push(join(fixture, 'ARTIFACTS'));
  for (const directory of directories)
    await assert.rejects(resetBuildDirectory(fixture, directory), /artifacts/);
  assert.equal(await readFile(join(outside, 'keep'), 'utf8'), '保留');
});

test('覆盖前拒绝目录链接，链接目标文件保留', async () => {
  const outside = join(fixture, 'linked-outside');
  await mkdir(outside);
  await writeFile(join(outside, 'keep'), '保留');
  await symlink(
    outside,
    join(fixture, 'artifacts/linked'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  await assert.rejects(
    resetBuildDirectory(fixture, join(fixture, 'artifacts/linked/output')),
    /链接/,
  );
  assert.equal(await readFile(join(outside, 'keep'), 'utf8'), '保留');
});

test('同一目录并发构建拒绝第二次清理，原输出和锁保留至结束', async () => {
  const directory = join(fixture, 'artifacts/concurrent');
  let finish;
  const waiting = new Promise((done) => {
    finish = done;
  });
  let started;
  const ready = new Promise((done) => {
    started = done;
  });
  const first = withBuildDirectory(
    fixture,
    directory,
    async (output) => {
      await writeFile(join(output, 'keep'), '在途构建');
      started();
      await waiting;
    },
    { reset: true },
  );
  await ready;
  try {
    await assert.rejects(
      withBuildDirectory(fixture, directory, () => assert.fail('不得进入'), { reset: true }),
      /正在使用/,
    );
    assert.equal(await readFile(join(directory, 'keep'), 'utf8'), '在途构建');
  } finally {
    finish();
    await first;
  }
});

test('构建失败释放锁，后续构建可覆盖失败残留', async () => {
  const directory = join(fixture, 'artifacts/failure');
  await assert.rejects(
    withBuildDirectory(
      fixture,
      directory,
      async (output) => {
        await writeFile(join(output, 'partial'), '失败残留');
        throw new Error('受控失败');
      },
      { reset: true },
    ),
    /受控失败/,
  );
  await withBuildDirectory(fixture, directory, async () => {}, { reset: true });
  assert.deepEqual(await readdir(directory), []);
});

test('市场构建显式使用同一 artifacts 目标，环境旧路径不能改写输出', async () => {
  const previous = process.env.CARGO_TARGET_DIR;
  process.env.CARGO_TARGET_DIR = join(fixture, 'forbidden-target');
  const calls = [];
  try {
    const execute = async (command, args, options) => {
      calls.push({ command, args, options });
      const profile = args.includes('--release') ? 'release' : 'debug';
      const output = join(fixture, 'artifacts/resource-server', profile);
      await mkdir(output, { recursive: true });
      await writeFile(
        join(output, `deviceforge-resource-server${process.platform === 'win32' ? '.exe' : ''}`),
        '市场单元夹具',
      );
    };
    const release = await buildResourceServer({ root: fixture, execute });
    const debug = await buildResourceServer({ root: fixture, debug: true, execute });
    const directory = join(fixture, 'artifacts/resource-server');
    const suffix = process.platform === 'win32' ? '.exe' : '';
    assert.equal(release, join(directory, `release/deviceforge-resource-server${suffix}`));
    assert.equal(debug, join(directory, `debug/deviceforge-resource-server${suffix}`));
    for (const call of calls) {
      assert.equal(call.command, 'cargo');
      assert.equal(call.args[call.args.indexOf('--target-dir') + 1], directory);
      assert.ok(call.args.includes('--locked'));
    }
    assert.ok(calls[0].args.includes('--release'));
    assert.ok(!calls[1].args.includes('--release'));
    await assert.rejects(access(join(fixture, 'forbidden-target')), { code: 'ENOENT' });
    await assert.rejects(access(join(fixture, 'artifacts/.resource-server.lock')), {
      code: 'ENOENT',
    });
  } finally {
    if (previous === undefined) delete process.env.CARGO_TARGET_DIR;
    else process.env.CARGO_TARGET_DIR = previous;
  }
});
