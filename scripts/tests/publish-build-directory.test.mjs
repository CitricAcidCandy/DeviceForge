import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, lstat, mkdir, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { publishBuildDirectory } from '../publish-build-directory.mjs';

const root = resolve(import.meta.dirname, '../..');
const output = join(root, 'artifacts/test-temp/publish-build-directory');
const marker = '.deviceforge-build.json';
const busy = (code = 'EBUSY') => Object.assign(new Error('定向模拟重命名失败'), { code });

async function fixture(unit, name) {
  const directory = join(output, name), parent = join(directory, 'artifacts/outputs');
  await mkdir(parent, { recursive: true });
  const checked = await realpath(directory), base = await realpath(output);
  unit.after(async () => {
    assert.equal(dirname(await realpath(checked)), base);
    await rm(checked, { recursive: true, force: true });
  });
  const destination = join(parent, 'sample');
  const context = { root: checked, destination, owner: '安全单元样例' };
  await publishBuildDirectory(context, async (stage) => writeFile(join(stage, 'result'), '旧交付'));
  return { ...context, parent, stage: join(parent, '.sample.stage'), previous: join(parent, '.sample.previous') };
}

test('固定构建目录覆盖不累积，失败保留旧交付并拒绝未知归属', async () => {
  const parent = join(output, 'artifacts/outputs');
  await mkdir(parent, { recursive: true });
  const destination = join(parent, 'sample');
  const options = { root: output, destination, owner: '单元样例' };
  try {
    await publishBuildDirectory(options, async (stage) => writeFile(join(stage, 'result'), '第一版'));
    await publishBuildDirectory(options, async (stage) => writeFile(join(stage, 'result'), '第二版'));
    assert.equal(await readFile(join(destination, 'result'), 'utf8'), '第二版');
    await assert.rejects(publishBuildDirectory(options, async () => { throw new Error('模拟失败'); }), /模拟失败/);
    assert.equal(await readFile(join(destination, 'result'), 'utf8'), '第二版');
    assert.deepEqual(await readdir(parent), ['sample']);
    await writeFile(join(destination, '.deviceforge-build.json'), '{"format_version":1,"owner":"其他目标"}');
    await assert.rejects(publishBuildDirectory(options, async () => {}), /归属/);
    assert.equal(await readFile(join(destination, 'result'), 'utf8'), '第二版');
  } finally {
    assert.ok(output.startsWith(join(root, 'artifacts/test-temp/') ));
    await rm(output, { recursive: true, force: true });
  }
});

test('目标内部junction拒绝覆盖，暂存内部junction拒绝提交和清理', async (unit) => {
  const context = await fixture(unit, 'nested-links'), external = join(context.root, 'external');
  await mkdir(external);
  await writeFile(join(external, 'user.txt'), '不得删除的用户内容');
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  const targetLink = join(context.destination, 'nested');
  await symlink(external, targetLink, type);
  let builds = 0;
  await assert.rejects(publishBuildDirectory(context, async () => { builds++; }), /链接|junction/);
  assert.equal(builds, 0);
  await rm(targetLink);
  await assert.rejects(publishBuildDirectory(context, async (stage) => {
    await mkdir(join(stage, 'nested'));
    await symlink(external, join(stage, 'nested/link'), type);
  }), /链接|junction/);
  assert.equal(await readFile(join(context.destination, 'result'), 'utf8'), '旧交付');
  assert.equal(await readFile(join(external, 'user.txt'), 'utf8'), '不得删除的用户内容');
  assert.ok((await lstat(join(context.stage, 'nested/link'))).isSymbolicLink());
});

test('暂存根替换为junction时不提交也不沿链接清理', async (unit) => {
  const context = await fixture(unit, 'stage-link'), external = join(context.root, 'external');
  await mkdir(external);
  await writeFile(join(external, 'user.txt'), '保持完整');
  const kept = join(context.root, 'kept-stage');
  await assert.rejects(publishBuildDirectory(context, async (stage) => {
    await rename(stage, kept);
    await symlink(external, stage, process.platform === 'win32' ? 'junction' : 'dir');
  }), /链接|真实路径/);
  assert.equal(await readFile(join(external, 'user.txt'), 'utf8'), '保持完整');
  assert.equal(await readFile(join(context.destination, 'result'), 'utf8'), '旧交付');
  assert.ok((await lstat(context.stage)).isSymbolicLink());
  assert.ok((await lstat(kept)).isDirectory());
});

test('同owner替换暂存inode仍拒绝提交并保留替换目录', async (unit) => {
  const context = await fixture(unit, 'stage-inode');
  await assert.rejects(publishBuildDirectory(context, async (stage) => {
    const kept = join(context.root, 'kept-stage');
    await rename(stage, kept);
    await cp(kept, stage, { recursive: true });
    await writeFile(join(stage, 'user.txt'), '另一个目录');
  }), /inode|身份/);
  assert.equal(await readFile(join(context.stage, 'user.txt'), 'utf8'), '另一个目录');
  assert.equal(await readFile(join(context.destination, 'result'), 'utf8'), '旧交付');
});

test('构建期间目标inode被替换时不认领另一个同owner目录', async (unit) => {
  const context = await fixture(unit, 'target-inode'), kept = join(context.root, 'kept-target');
  await assert.rejects(publishBuildDirectory(context, async () => {
    await rename(context.destination, kept);
    await mkdir(context.destination);
    await writeFile(join(context.destination, marker), JSON.stringify({ format_version: 1, owner: context.owner }));
    await writeFile(join(context.destination, 'result'), '其他任务的目录');
  }), /inode|身份/);
  assert.equal(await readFile(join(context.destination, 'result'), 'utf8'), '其他任务的目录');
  assert.equal(await readFile(join(kept, 'result'), 'utf8'), '旧交付');
  await assert.rejects(lstat(context.stage), { code: 'ENOENT' });
});

test('构建后暂存owner必须复核，空暂存旁路目录不能自动接管', async (unit) => {
  const context = await fixture(unit, 'stage-owner');
  await assert.rejects(publishBuildDirectory(context, async (stage) => {
    await writeFile(join(stage, marker), JSON.stringify({ format_version: 1, owner: '其他任务' }));
  }), /归属/);
  assert.equal(JSON.parse(await readFile(join(context.stage, marker), 'utf8')).owner, '其他任务');
  await rm(context.stage, { recursive: true });
  await mkdir(context.stage);
  await assert.rejects(publishBuildDirectory(context, async () => {}), /ENOENT|归属/);
  assert.ok((await lstat(context.stage)).isDirectory());
  assert.equal(await readFile(join(context.destination, 'result'), 'utf8'), '旧交付');
});

test('明确共享冲突有限重试，每次核对身份，成功后清理固定previous', async (unit) => {
  const context = await fixture(unit, 'retry'), pauses = [];
  let calls = 0;
  const result = await publishBuildDirectory(context, async (stage) => {
    await writeFile(join(stage, 'result'), '新交付');
    return { archive: join(context.destination, 'result') };
  }, {
    rename: async (source, target) => {
      if (++calls <= 2) throw busy(calls === 1 ? 'EPERM' : 'EACCES');
      await rename(source, target);
    }, delay: async (milliseconds) => { pauses.push(milliseconds); },
  });
  assert.deepEqual(pauses, [25, 50]);
  assert.equal(calls, 4);
  assert.deepEqual(result, { archive: join(context.destination, 'result') });
  assert.equal(await readFile(result.archive, 'utf8'), '新交付');
  assert.deepEqual(await readdir(context.parent), ['sample']);
});

test('持续占用重试有界，不改变旧交付并清理本次普通暂存', async (unit) => {
  const context = await fixture(unit, 'retry-limit'), pauses = [];
  let calls = 0;
  await assert.rejects(publishBuildDirectory(context, async () => {}, {
    rename: async () => { calls++; throw busy(); },
    delay: async (milliseconds) => { pauses.push(milliseconds); },
  }), { code: 'EBUSY' });
  assert.equal(calls, 7);
  assert.deepEqual(pauses, [25, 50, 100, 200, 400, 800]);
  assert.equal(await readFile(join(context.destination, 'result'), 'utf8'), '旧交付');
  assert.deepEqual(await readdir(context.parent), ['sample']);
});

test('提交重命名明确失败时恢复原inode旧交付', async (unit) => {
  const context = await fixture(unit, 'commit-failure'), identity = await lstat(context.destination);
  let calls = 0;
  await assert.rejects(publishBuildDirectory(context, async (stage) => writeFile(join(stage, 'result'), '新交付'), {
    rename: async (source, target) => {
      if (++calls === 2) throw busy('EXDEV');
      await rename(source, target);
    },
  }), { code: 'EXDEV' });
  assert.equal(calls, 3);
  assert.equal((await lstat(context.destination)).ino, identity.ino);
  assert.equal(await readFile(join(context.destination, 'result'), 'utf8'), '旧交付');
  assert.deepEqual(await readdir(context.parent), ['sample']);
});

test('恢复也失败时保留固定previous与stage，禁止新构建清除现场', async (unit) => {
  const context = await fixture(unit, 'restore-failure');
  let calls = 0;
  await assert.rejects(publishBuildDirectory(context, async (stage) => writeFile(join(stage, 'result'), '新交付'), {
    rename: async (source, target) => {
      if (++calls > 1) throw busy('EXDEV');
      await rename(source, target);
    },
  }), /旧交付恢复未确认/);
  assert.equal(await readFile(join(context.previous, 'result'), 'utf8'), '旧交付');
  assert.equal(await readFile(join(context.stage, 'result'), 'utf8'), '新交付');
  await assert.rejects(publishBuildDirectory(context, async () => assert.fail('不得继续构建')), /备份尚待核对/);
  assert.equal(await readFile(join(context.previous, 'result'), 'utf8'), '旧交付');
});

test('重命名已执行但返回错误时仅核对原inode，不重复提交', async (unit) => {
  const context = await fixture(unit, 'rename-readback');
  let calls = 0;
  await publishBuildDirectory(context, async (stage) => writeFile(join(stage, 'result'), '新交付'), {
    rename: async (source, target) => {
      calls++;
      await rename(source, target);
      throw busy('EPERM');
    }, delay: async () => assert.fail('已提交的移动不得重试'),
  });
  assert.equal(calls, 2);
  assert.equal(await readFile(join(context.destination, 'result'), 'utf8'), '新交付');
  assert.deepEqual(await readdir(context.parent), ['sample']);
});

test('重试期间源目录换代时立即停止，不移动或清理替换目录', async (unit) => {
  const context = await fixture(unit, 'retry-inode'), kept = join(context.root, 'kept-target');
  let calls = 0;
  await assert.rejects(publishBuildDirectory(context, async () => {}, {
    rename: async () => { calls++; throw busy(); },
    delay: async () => {
      await rename(context.destination, kept);
      await cp(kept, context.destination, { recursive: true });
      await writeFile(join(context.destination, 'result'), '替换目录');
    },
  }), /inode|身份/);
  assert.equal(calls, 1);
  assert.equal(await readFile(join(context.destination, 'result'), 'utf8'), '替换目录');
  assert.equal(await readFile(join(kept, 'result'), 'utf8'), '旧交付');
  assert.deepEqual(await readdir(context.parent), ['sample']);
});

test('重试期间提交目标被占用时保留旧备份且不覆盖其他目录', async (unit) => {
  const context = await fixture(unit, 'retry-destination');
  let calls = 0;
  await assert.rejects(publishBuildDirectory(context, async (stage) => writeFile(join(stage, 'result'), '新交付'), {
    rename: async (source, target) => {
      calls++;
      if (source === context.stage) throw busy();
      await rename(source, target);
    }, delay: async () => {
      await mkdir(context.destination);
      await writeFile(join(context.destination, 'result'), '其他任务');
    },
  }), /目标已存在/);
  assert.equal(calls, 2);
  assert.equal(await readFile(join(context.destination, 'result'), 'utf8'), '其他任务');
  assert.equal(await readFile(join(context.previous, 'result'), 'utf8'), '旧交付');
  assert.equal(await readFile(join(context.stage, 'result'), 'utf8'), '新交付');
});

test('清理previous前递归复核，内部junction出现时保留备份', async (unit) => {
  const context = await fixture(unit, 'previous-tree'), external = join(context.root, 'external');
  await mkdir(external);
  await writeFile(join(external, 'result'), '其他数据');
  await assert.rejects(publishBuildDirectory(context, async (stage) => writeFile(join(stage, 'result'), '新交付'), {
    rename: async (source, target) => {
      await rename(source, target);
      if (source === context.stage) {
        await symlink(external, join(context.previous, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
      }
    },
  }), /链接|junction/);
  assert.equal(await readFile(join(context.destination, 'result'), 'utf8'), '新交付');
  assert.equal(await readFile(join(context.previous, 'result'), 'utf8'), '旧交付');
  assert.equal(await readFile(join(external, 'result'), 'utf8'), '其他数据');
});

test('同输出并发构建由现有固定锁互斥', async (unit) => {
  const context = await fixture(unit, 'mutex');
  let unlock, enter;
  const entered = new Promise((done) => { enter = done; });
  const gate = new Promise((done) => { unlock = done; });
  const first = publishBuildDirectory(context, async (stage) => {
    enter();
    await gate;
    await writeFile(join(stage, 'result'), '第一任务');
  });
  try {
    await entered;
    await assert.rejects(publishBuildDirectory(context, async () => assert.fail('不得进入第二任务')), /正在使用|占用|锁/);
  } finally {
    unlock();
    await first;
  }
  assert.equal(await readFile(join(context.destination, 'result'), 'utf8'), '第一任务');
  assert.deepEqual(await readdir(context.parent), ['sample']);
});
