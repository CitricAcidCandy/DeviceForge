import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm, rmdir, realpath, lstat, rename, symlink, cp } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { packPlugin } from '../src/plugin-authoring/pack.mjs';
import { finalizePreparedPlugin } from '../src/plugin-authoring/prepared.mjs';
import { outputPaths, withOutputLock, removeOutputDirectory, directoryIdentity } from '../src/plugin-authoring/output.mjs';
import { commitOutput } from '../src/plugin-authoring/transaction.mjs';
import { ownerName } from '../src/plugin-authoring/delivery.mjs';
import { packRelease, jsonBytes, verifyReleaseDirectory } from '../../scripts/plugin-releases/pack.mjs';
import { writeZip } from '../../scripts/plugin-releases/archive.mjs';

const json = async (path) => JSON.parse(await readFile(path, 'utf8'));

async function fixture(unit) {
  const parent = await realpath(tmpdir()), root = await mkdtemp(join(parent, 'deviceforge-pack-output-'));
  unit.after(async () => {
    assert.equal(dirname(await realpath(root)), parent);
    assert.ok(basename(root).startsWith('deviceforge-pack-output-'));
    await rm(root, { recursive: true, force: true });
  });
  const source = join(root, 'manifest.json'), destination = join(root, 'package');
  const declaration = { manifest_version: 1, id: 'example', version: '1.0.0',
    name: '固定目录测试', description: '验证目录归属与失败安全。', components: [{ kind: 'browser', files: ['index.js'],
      entrypoints: { any: { runtime: 'browser', path: 'index.js' } } }] };
  await writeFile(source, JSON.stringify(declaration));
  await writeFile(join(root, 'index.js'), 'export default {apiVersion:2,panels:[]};');
  return { root, source, destination, declaration, paths: outputPaths(destination) };
}

test('固定输出准备与覆盖只复用同一暂存和回执，旧版本归档不累积', async (unit) => {
  const context = await fixture(unit);
  const first = await packPlugin({ ...context, prepareOnly: true });
  assert.equal(first.staging, context.paths.staging);
  assert.equal(first.receipt, context.paths.receipt);
  const before = await readFile(first.receipt);
  await assert.rejects(packPlugin(context), /收尾|回执/);
  assert.deepEqual(await readFile(first.receipt), before);
  const original = await finalizePreparedPlugin(first.receipt);
  context.declaration.version = '1.1.0';
  await writeFile(context.source, JSON.stringify(context.declaration));
  const next = await packPlugin({ ...context, prepareOnly: true });
  assert.equal(next.receipt, first.receipt);
  assert.equal(next.staging, first.staging);
  assert.equal((await json(join(context.destination, 'pack-report.json'))).version, '1.0.0');
  const result = await finalizePreparedPlugin(next.receipt);
  assert.equal(result.version, '1.1.0');
  assert.equal((await finalizePreparedPlugin(next.receipt)).sha256, result.sha256);
  await assert.rejects(lstat(original.archive), { code: 'ENOENT' });
  for (const path of [context.paths.staging, context.paths.rollback, context.paths.lock, context.paths.pending])
    await assert.rejects(lstat(path), { code: 'ENOENT' });
  assert.deepEqual((await readdir(context.root)).filter((name) => name.includes('deviceforge-pack')), [basename(first.receipt)]);
});

test('重新打包构建失败保持旧交付和旧回执，外加成员或空目录均拒绝删除', async (unit) => {
  const context = await fixture(unit), original = await packPlugin(context);
  const bytes = await readFile(original.archive), receipt = await readFile(context.paths.receipt);
  await rm(join(context.root, 'index.js'));
  await assert.rejects(packPlugin(context), /ENOENT/);
  assert.deepEqual(await readFile(original.archive), bytes);
  assert.deepEqual(await readFile(context.paths.receipt), receipt);
  await assert.rejects(lstat(context.paths.staging), { code: 'ENOENT' });
  await writeFile(join(context.root, 'index.js'), 'export default {};');
  await mkdir(join(context.destination, 'user-data'));
  await assert.rejects(packPlugin(context), /归属|完整性/);
  assert.ok((await lstat(join(context.destination, 'user-data'))).isDirectory());
  await rmdir(join(context.destination, 'user-data'));
  await writeFile(join(context.destination, 'user.txt'), '不能删除');
  await assert.rejects(packPlugin(context), /归属|完整性/);
  assert.equal(await readFile(join(context.destination, 'user.txt'), 'utf8'), '不能删除');
});

test('目录互斥跨异步调用生效，不同输出互不阻塞，异常后回收本次锁', async (unit) => {
  const context = await fixture(unit);
  await withOutputLock(context.destination, async () => {
    await assert.rejects(packPlugin(context), { code: 'EBUSY' });
    await assert.rejects(withOutputLock(context.destination, async () => {}), { code: 'EBUSY' });
    await packPlugin({ ...context, destination: join(context.root, 'other-package') });
  });
  await assert.rejects(withOutputLock(context.destination, async () => { throw new Error('测试退出'); }), /测试退出/);
  await packPlugin(context);
  await assert.rejects(lstat(context.paths.lock), { code: 'ENOENT' });
});

test('固定旁路目录和非归属输出存在时拒绝接管，清理helper拒绝越界', async (unit) => {
  const context = await fixture(unit);
  for (const path of [context.destination, context.paths.staging, context.paths.rollback, context.paths.pending, context.paths.receipt]) {
    await mkdir(path);
    await writeFile(join(path, 'user.txt'), '保留原内容');
    await assert.rejects(packPlugin(context), /归属|完整性|收尾|普通/);
    assert.equal(await readFile(join(path, 'user.txt'), 'utf8'), '保留原内容');
    await rm(path, { recursive: true });
  }
  await withOutputLock(context.destination, async (output) => {
    await assert.rejects(removeOutputDirectory(output, context.root, directoryIdentity(await lstat(context.root)), async () => {}), /越界/);
  });
});

test('父目录junction和暂存或目标链接均拒绝，不沿链接清理', async (unit) => {
  const context = await fixture(unit), external = join(context.root, 'external');
  await mkdir(external);
  await writeFile(join(external, 'user.txt'), '链接外的内容');
  const link = join(context.root, 'linked-parent');
  await symlink(external, link, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(packPlugin({ ...context, destination: join(link, 'package') }), /链接|junction|真实路径/);
  for (const path of [context.paths.staging, context.destination]) {
    await symlink(external, path, process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(packPlugin(context), /归属|完整性|收尾/);
    await rm(path);
  }
  assert.equal(await readFile(join(external, 'user.txt'), 'utf8'), '链接外的内容');
});

test('准备暂存换inode、归属来源或平台变化拒绝认领，原交付不变', async (unit) => {
  const context = await fixture(unit), original = await packPlugin(context);
  const bytes = await readFile(original.archive);
  const prepared = await packPlugin({ ...context, prepareOnly: true });
  const replacement = join(context.root, 'replacement');
  await cp(prepared.staging, replacement, { recursive: true });
  await rm(prepared.staging, { recursive: true });
  await rename(replacement, prepared.staging);
  await assert.rejects(finalizePreparedPlugin(prepared.receipt), /inode|身份/);
  assert.deepEqual(await readFile(original.archive), bytes);
  await rm(prepared.staging, { recursive: true });
  await rm(prepared.receipt);
  await assert.rejects(packPlugin({ ...context, platform: 'linux-arm64' }), /归属|完整性/);
  const otherSource = join(context.root, 'other.json');
  await cp(context.source, otherSource);
  await assert.rejects(packPlugin({ ...context, source: otherSource }), /归属|完整性/);
});

test('提交明确失败恢复旧交付，固定原暂存和回执仍可接续', async (unit) => {
  const context = await fixture(unit), original = await packPlugin(context);
  const bytes = await readFile(original.archive);
  await writeFile(join(context.root, 'index.js'), 'export default {apiVersion:2,commands:[]};');
  const prepared = await packPlugin({ ...context, prepareOnly: true });
  let attempts = 0;
  const receipt = await json(prepared.receipt);
  await assert.rejects(withOutputLock(context.destination, (output) => commitOutput(output, receipt, {
    rename: async (source, target) => {
      attempts++;
      if (attempts === 2) throw Object.assign(new Error('定向模拟提交失败'), { code: 'EXDEV' });
      await rename(source, target);
    },
  })), /定向模拟提交失败/);
  assert.equal(attempts, 3);
  assert.deepEqual(await readFile(original.archive), bytes);
  await assert.rejects(lstat(context.paths.rollback), { code: 'ENOENT' });
  assert.ok((await lstat(prepared.staging)).isDirectory());
  assert.notEqual((await finalizePreparedPlugin(prepared.receipt)).sha256, original.sha256);
});

test('目录提交unknown只观察原回执，源仍在时不重放，晚到成功后可确认', async (unit) => {
  const context = await fixture(unit), prepared = await packPlugin({ ...context, prepareOnly: true });
  let attempts = 0;
  await assert.rejects(withOutputLock(context.destination, async (output) => commitOutput(output, await json(prepared.receipt), {
    rename: async () => {
      attempts++;
      throw Object.assign(new Error('模拟系统提交未知'), { code: 'DIRECTORY_COMMIT_UNCONFIRMED' });
    },
  })), /提交未知/);
  assert.equal(attempts, 1);
  await assert.rejects(finalizePreparedPlugin(prepared.receipt), /仍未知|仅回读/);
  await assert.rejects(packPlugin(context), /收尾|回执/);
  await rename(prepared.staging, prepared.target);
  const report = await finalizePreparedPlugin(prepared.receipt);
  assert.equal(report.state, 'completed');
  assert.equal((await finalizePreparedPlugin(prepared.receipt)).sha256, report.sha256);
});

test('旧交付移动到回滚后回执unknown可沿原身份接续，不重派旧移动', async (unit) => {
  const context = await fixture(unit);
  await packPlugin(context);
  await writeFile(join(context.root, 'index.js'), 'export default {apiVersion:2,services:[]};');
  const prepared = await packPlugin({ ...context, prepareOnly: true });
  let attempts = 0;
  await assert.rejects(withOutputLock(context.destination, async (output) => commitOutput(output, await json(prepared.receipt), {
    rename: async (source, target) => {
      attempts++;
      await rename(source, target);
      throw Object.assign(new Error('旧目录移动未知'), { code: 'DIRECTORY_COMMIT_UNCONFIRMED' });
    },
  })), /移动未知/);
  assert.equal(attempts, 1);
  assert.ok((await lstat(context.paths.rollback)).isDirectory());
  const report = await finalizePreparedPlugin(prepared.receipt);
  assert.equal(report.state, 'completed');
  await assert.rejects(lstat(context.paths.rollback), { code: 'ENOENT' });
});

test('新交付提交unknown期间保留固定旧回滚，原提交晚到后只核对并回收旧交付', async (unit) => {
  const context = await fixture(unit), original = await packPlugin(context);
  await writeFile(join(context.root, 'index.js'), 'export default {apiVersion:2,modules:[]};');
  const prepared = await packPlugin({ ...context, prepareOnly: true });
  let attempts = 0;
  await assert.rejects(withOutputLock(context.destination, async (output) => commitOutput(output, await json(prepared.receipt), {
    rename: async (source, target) => {
      attempts++;
      if (attempts === 2) throw Object.assign(new Error('新目录提交未知'), { code: 'DIRECTORY_COMMIT_UNCONFIRMED' });
      await rename(source, target);
    },
  })), /提交未知/);
  assert.equal(attempts, 2);
  assert.equal((await json(join(context.paths.rollback, 'pack-report.json'))).sha256, original.sha256);
  await assert.rejects(finalizePreparedPlugin(prepared.receipt), /仍未知|仅回读/);
  await rename(prepared.staging, prepared.target);
  assert.equal((await finalizePreparedPlugin(prepared.receipt)).state, 'completed');
  await assert.rejects(lstat(context.paths.rollback), { code: 'ENOENT' });
});

test('移走旧交付后发生取消仍恢复旧目录，不将取消传播到必要回滚', async (unit) => {
  const context = await fixture(unit), original = await packPlugin(context);
  const bytes = await readFile(original.archive), controller = new AbortController();
  const prepared = await packPlugin({ ...context, prepareOnly: true });
  let attempts = 0;
  await assert.rejects(withOutputLock(context.destination, async (output) => commitOutput(output, await json(prepared.receipt), {
    signal: controller.signal,
    rename: async (source, target) => {
      await rename(source, target);
      if (++attempts === 1) setImmediate(() => controller.abort(new Error('旧目录移动后取消')));
    },
  })), /移动后取消/);
  assert.equal(attempts, 2);
  assert.deepEqual(await readFile(original.archive), bytes);
  await assert.rejects(lstat(context.paths.rollback), { code: 'ENOENT' });
  assert.equal((await finalizePreparedPlugin(prepared.receipt)).state, 'completed');
});

test('旧随机回执仅兼容读取和收尾，重入只核对同一完整字节', async (unit) => {
  const context = await fixture(unit), prepared = await packPlugin({ ...context, prepareOnly: true });
  const current = await json(prepared.receipt), staging = join(context.root, '.deviceforge-pack-Abc123');
  await rename(prepared.staging, staging);
  const receipt = `${staging}.json`;
  await writeFile(receipt, JSON.stringify({ ...current, formatVersion: 1, token: '历史回执夹具', staging }));
  await rm(prepared.receipt);
  const first = await finalizePreparedPlugin(receipt);
  assert.equal(first.state, 'completed');
  assert.equal((await finalizePreparedPlugin(receipt)).sha256, first.sha256);
  assert.equal((await readdir(context.root)).some((name) => name === basename(prepared.receipt)), false);
});

async function releaseFixture(context) {
  await writeZip(join(context.root, 'component.zip'), [
    { name: 'package/package.json', bytes: jsonBytes({ version: '1.0.0', deviceforge: { kind: 'server',
      manifest: 'plugin.json', entrypoints: { any: { runtime: 'node', path: 'entry.mjs' } } } }) },
    { name: 'package/plugin.json', bytes: jsonBytes({ id: 'demo', version: '1.0.0' }) },
    { name: 'package/entry.mjs', bytes: Buffer.from('export default {};') },
  ]);
  const source = join(context.root, 'release-source.json'), inputs = join(context.root, 'inputs.json');
  await writeFile(source, jsonBytes({ format_version: 1, host_api_version: 2, id: 'demo', version: '1.0.0',
    name: '发行测试', description: '组合既有字节。', components: [{ id: 'demo', kind: 'server', version: '1.0.0', variants: [] }], tools: [] }));
  await writeFile(inputs, jsonBytes({ components: { demo: { file: 'component.zip', platform: 'any', format: 'zip' } } }));
  return { source, inputs, destination: context.destination, platform: 'win32-x64' };
}

test('packRelease复用同父固定事务，覆盖归属原目标且失败不改变旧字节与回执', async (unit) => {
  const context = await fixture(unit), options = await releaseFixture(context);
  const first = await packRelease(options), bytes = await readFile(first.archive);
  const second = await packRelease(options);
  assert.equal(second.sha256, first.sha256);
  assert.equal(second.archive, first.archive);
  assert.equal((await verifyReleaseDirectory(context.destination)).manifest.format_version, 1);
  assert.ok((await lstat(join(context.destination, ownerName))).isFile());
  const receipt = await readFile(context.paths.receipt);
  await writeFile(options.inputs, jsonBytes({ components: { demo: { file: 'missing.zip', platform: 'any', format: 'zip' } } }));
  await assert.rejects(packRelease(options), /ENOENT/);
  assert.deepEqual(await readFile(first.archive), bytes);
  assert.deepEqual(await readFile(context.paths.receipt), receipt);
  await withOutputLock(context.destination, async () => {
    await assert.rejects(packRelease(options), { code: 'EBUSY' });
  });
  for (const path of [context.paths.staging, context.paths.rollback, context.paths.pending, context.paths.lock])
    await assert.rejects(lstat(path), { code: 'ENOENT' });
});
