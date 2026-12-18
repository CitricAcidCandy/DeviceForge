import assert from 'node:assert/strict';
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import {
  resetWorkspaceResumeInputs, withWorkspaceBuildDirectory, withWorkspaceRelease, workspaceBuildOutput,
} from '../scripts/workspace-release-directory.ts';
import { assertReleaseReceiptsSettled, resumePreparedRelease } from '../scripts/workspace-release-receipts.ts';
import { buildWorkspacePlugins } from '../scripts/build-workspace-plugins.ts';
const cliPack: unknown = await import(new URL('../../cli/src/plugin-authoring/pack.mjs', import.meta.url).href);

const temporary = resolve(import.meta.dirname, '../../artifacts/build-cache/browser-plugin-unit-tests');

async function fixture(unit: test.TestContext) {
  const root = join(temporary, unit.name.replaceAll(/[^a-zA-Z0-9_-]/gu, '_'));
  await mkdir(join(root, 'frontend'), { recursive: true });
  const checked = await realpath(root);
  unit.after(async () => {
    assert.equal(dirname(await realpath(checked)), await realpath(temporary));
    await rm(checked, { recursive: true, force: true });
  });
  return { root: checked, frontend: join(checked, 'frontend'), output: join(checked, 'artifacts/build-cache/browser-plugins') };
}

async function candidate(work: string, text: string): Promise<void> {
  await mkdir(join(work, 'releases'), { recursive: true });
  await writeFile(join(work, 'payload.txt'), text);
  await writeFile(join(work, 'build-report.json'), '{}');
}

test('fixed_default_and_invalid_output', async (unit) => {
  const current = await fixture(unit);
  assert.equal(workspaceBuildOutput(current.frontend), current.output);
  for (const output of [join(current.frontend, 'artifacts/output'), join(current.root, 'artifacts'), current.frontend])
    assert.throws(() => workspaceBuildOutput(current.frontend, output), /根 artifacts/);
  await assert.rejects(buildWorkspacePlugins({ frontend: current.frontend, output: current.frontend,
    signal: AbortSignal.timeout(1000) }), /根 artifacts/);
});

test('fixed_overwrite_retains_previous_delivery_on_failure', async (unit) => {
  const current = await fixture(unit);
  await withWorkspaceRelease(current, async (work) => { await candidate(work, '旧交付'); });
  await assert.rejects(withWorkspaceRelease(current, async (work) => {
    await writeFile(join(work, 'build-failure.json'), '{}');
    await writeFile(join(work, 'payload.txt'), '失败候选');
    throw new Error('单元注入失败');
  }), /单元注入失败/);
  assert.equal(await readFile(join(current.output, 'payload.txt'), 'utf8'), '旧交付');
  const staging = join(dirname(current.output), '.browser-plugins-staging');
  assert.equal(await readFile(join(staging, 'payload.txt'), 'utf8'), '失败候选');
  await withWorkspaceRelease({ ...current, resume: true }, async (work) => {
    assert.equal(work, staging);
    await candidate(work, '接续交付');
  });
  assert.equal(await readFile(join(current.output, 'payload.txt'), 'utf8'), '接续交付');
  await assert.rejects(lstat(staging), { code: 'ENOENT' });
  await assert.rejects(lstat(join(dirname(current.output), '.browser-plugins-previous')), { code: 'ENOENT' });
  await withWorkspaceRelease(current, async (work) => { await candidate(work, '覆盖交付'); });
  assert.equal(await readFile(join(current.output, 'payload.txt'), 'utf8'), '覆盖交付');
});

test('shared_root_lock_rejects_concurrent_build_and_releases_after_failure', async (unit) => {
  const current = await fixture(unit);
  await withWorkspaceBuildDirectory(current.root, current.output, async () => {
    await assert.rejects(withWorkspaceRelease(current, async () => { assert.fail('不能进入第二次构建'); }), /构建目录正在使用/);
  });
  await assert.rejects(withWorkspaceRelease(current, async () => { throw new Error('失败释放锁'); }), /失败释放锁/);
  await withWorkspaceRelease(current, async (work) => { await candidate(work, '锁已释放'); });
});

test('unowned_directory_and_symlink_are_never_reset', async (unit) => {
  const current = await fixture(unit);
  await mkdir(current.output, { recursive: true });
  await writeFile(join(current.output, 'user.txt'), '用户文件');
  await assert.rejects(withWorkspaceRelease(current, async () => {}), /ENOENT|不属于本目标/);
  assert.equal(await readFile(join(current.output, 'user.txt'), 'utf8'), '用户文件');
  const outside = join(current.root, 'outside');
  await mkdir(outside);
  const linked = join(current.root, 'artifacts/linked');
  await symlink(outside, linked, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(withWorkspaceRelease({ ...current, output: linked }, async () => {}), /普通目录|链接跳转/);
  await rm(linked);
});

test('unresolved_receipt_blocks_reset_and_keeps_staging_bytes', async (unit) => {
  const current = await fixture(unit);
  let receiptFile = '';
  await assert.rejects(withWorkspaceRelease(current, async (work) => {
    const releases = join(work, 'releases'), staging = join(releases, '.deviceforge-pack-staging');
    await mkdir(staging, { recursive: true });
    await writeFile(join(staging, 'payload.txt'), '未知提交必须保留');
    receiptFile = join(releases, '.deviceforge-pack-staging.json');
    await writeFile(receiptFile, JSON.stringify({ state: 'prepared', staging, target: join(releases, 'fixture') }));
    await writeFile(join(work, 'build-failure.json'), '{}');
    throw new Error('模拟提交未知');
  }), /模拟提交未知/);
  await assert.rejects(withWorkspaceRelease(current, async () => {}), /禁止重置.*先 finalize/);
  assert.ok((await readFile(receiptFile)).length);
  assert.equal(await readFile(join(receiptFile.slice(0, -5), 'payload.txt'), 'utf8'), '未知提交必须保留');
  await assert.rejects(resumePreparedRelease(join(dirname(receiptFile), 'fixture'), AbortSignal.timeout(1000)), /准备回执/);
});

test('fixed_resume_inputs_are_reused_without_timestamp_directories', async (unit) => {
  const current = await fixture(unit);
  await withWorkspaceRelease(current, async (work) => {
    const first = await resetWorkspaceResumeInputs(work);
    await mkdir(first);
    await writeFile(join(first, 'old.txt'), '旧候选输入');
    const second = await resetWorkspaceResumeInputs(work);
    assert.equal(second, first);
    await assert.rejects(lstat(second), { code: 'ENOENT' });
    assert.equal((await readdir(work)).some((name) => name.startsWith('resume-inputs-')), false);
    await candidate(work, '完成');
  });
});

test('malformed_or_orphan_prepare_state_blocks_reset', async (unit) => {
  const current = await fixture(unit), releases = join(current.root, 'releases');
  await mkdir(releases);
  const receipt = join(releases, '.deviceforge-pack.json');
  await writeFile(receipt, '{');
  await assert.rejects(assertReleaseReceiptsSettled(releases), /先 finalize/);
  await rm(receipt);
  await mkdir(join(releases, '.deviceforge-pack-staging'));
  await assert.rejects(assertReleaseReceiptsSettled(releases), /先 finalize/);
});

test('fixed_cli_receipt_unknown_is_read_back_before_batch_commit_without_repacking', async (unit) => {
  const current = await fixture(unit);
  let receiptFile = '', originalReport = '';
  await assert.rejects(withWorkspaceRelease(current, async (work) => {
    const releases = join(work, 'releases'), target = join(releases, 'fixture'), source = join(work, 'source');
    await mkdir(releases);
    await mkdir(join(source, 'dist'), { recursive: true });
    const manifest = { manifest_version: 1, id: 'fixture', version: '1.0.0', name: '单元夹具', description: '准备回执单元',
      components: [{ kind: 'browser', files: ['dist'], entrypoints: { any: { runtime: 'browser', path: 'dist/index.js' } } }] };
    await writeFile(join(source, 'dist/index.js'), 'export default (identity) => ({ ...identity, panels: [] });');
    await writeFile(join(source, 'manifest.json'), JSON.stringify(manifest));
    assert.ok(cliPack !== null && typeof cliPack === 'object' && 'packPlugin' in cliPack && typeof cliPack.packPlugin === 'function');
    const prepared: unknown = await cliPack.packPlugin({ source: join(source, 'manifest.json'), destination: target, prepareOnly: true });
    assert.ok(prepared !== null && typeof prepared === 'object' && 'receipt' in prepared && typeof prepared.receipt === 'string' &&
      'staging' in prepared && typeof prepared.staging === 'string');
    receiptFile = prepared.receipt;
    originalReport = await readFile(join(prepared.staging, 'pack-report.json'), 'utf8');
    const receipt: unknown = JSON.parse(await readFile(receiptFile, 'utf8'));
    assert.ok(receipt !== null && typeof receipt === 'object' && 'identity' in receipt);
    await writeFile(receiptFile, JSON.stringify({ ...receipt,
      pendingMove: { source: prepared.staging, target, identity: receipt.identity } }));
    await rename(prepared.staging, target);
    await writeFile(join(work, 'build-failure.json'), '{}');
    throw new Error('准备完成后中断');
  }), /准备完成后中断/);
  await assert.rejects(withWorkspaceRelease(current, async () => {}), /先 finalize/);
  await withWorkspaceRelease({ ...current, resume: true }, async (work) => {
    await resumePreparedRelease(join(work, 'releases/fixture'), AbortSignal.timeout(5000));
    assert.deepEqual(await assertReleaseReceiptsSettled(join(work, 'releases')), [receiptFile]);
    await candidate(work, '接续回读完成');
  });
  assert.equal(await readFile(join(current.output, 'releases/fixture/pack-report.json'), 'utf8'), originalReport);
  assert.deepEqual(await readdir(join(current.output, 'releases')), ['fixture']);
});

test('fixed_cli_pending_move_or_orphan_stage_blocks_new_build', async (unit) => {
  const current = await fixture(unit), releases = join(current.root, 'releases');
  await mkdir(releases);
  const receipt = join(releases, '.fixture.deviceforge-pack.json'), target = join(releases, 'fixture');
  await mkdir(target);
  await writeFile(receipt, JSON.stringify({ state: 'prepared', target,
    staging: join(releases, '.fixture.deviceforge-pack'), pendingMove: { source: '未知原路径' } }));
  await assert.rejects(assertReleaseReceiptsSettled(releases), /禁止重置.*先 finalize/);
  await rm(receipt);
  await mkdir(join(releases, '.fixture.deviceforge-pack'));
  await assert.rejects(assertReleaseReceiptsSettled(releases), /先 finalize/);
});

test('batch_commit_rechecks_cancellation_and_preserves_previous_delivery', async (unit) => {
  const current = await fixture(unit);
  await withWorkspaceRelease(current, async (work) => { await candidate(work, '原交付'); });
  const controller = new AbortController();
  await assert.rejects(withWorkspaceRelease({ ...current, signal: controller.signal }, async (work) => {
    await candidate(work, '取消候选');
    controller.abort(new Error('取消批次提交'));
  }), /取消批次提交/);
  assert.equal(await readFile(join(current.output, 'payload.txt'), 'utf8'), '原交付');
  const staging = join(dirname(current.output), '.browser-plugins-staging');
  await assert.rejects(lstat(join(staging, 'build-report.json')), { code: 'ENOENT' });
  assert.match(await readFile(join(staging, 'build-failure.json'), 'utf8'), /取消批次提交/);
});
