import { lstat, mkdir, readFile, readdir, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { inside, object, readObject } from './workspace-release-inputs.ts';
import { assertReleaseReceiptsSettled } from './workspace-release-receipts.ts';

const directoryTools: unknown = await import(new URL('../../scripts/build-directory.mjs', import.meta.url).href);
const marker = '.workspace-browser-build.json';

export function workspaceBuildOutput(frontend: string, output?: string): string {
  const artifacts = resolve(frontend, '../artifacts');
  const target = output === undefined ? join(artifacts, 'build-cache/browser-plugins') : resolve(output);
  if (!inside(artifacts, target)) throw new Error('浏览器发行输出必须位于工程根 artifacts 的普通子目录内');
  return target;
}

export async function withWorkspaceBuildDirectory<Result>(
  root: string, directory: string, action: (directory: string) => Promise<Result>,
): Promise<Result> {
  if (!object(directoryTools) || typeof directoryTools.withBuildDirectory !== 'function')
    throw new Error('根构建目录工具缺少 withBuildDirectory');
  let result: { value: Result } | undefined;
  await directoryTools.withBuildDirectory(root, directory, async (checked: string) => {
    result = { value: await action(checked) };
  });
  if (!result) throw new Error('根构建目录工具未执行受锁保护的操作');
  return result.value;
}

async function exists(path: string): Promise<boolean> {
  try { await lstat(path); return true; }
  catch (error) { if (object(error) && error.code === 'ENOENT') return false; throw error; }
}

async function ordinaryTree(directory: string): Promise<void> {
  const state = await lstat(directory);
  if (!state.isDirectory() || state.isSymbolicLink() || resolve(await realpath(directory)) !== resolve(directory))
    throw new Error(`构建路径必须为普通目录，禁止链接跳转：${directory}`);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await ordinaryTree(path);
    else if (!entry.isFile()) throw new Error(`构建目录包含链接或特殊文件：${path}`);
  }
}

async function owned(directory: string, target: string): Promise<void> {
  await ordinaryTree(directory);
  const identity = await readObject(join(directory, marker));
  if (identity.formatVersion !== 1 || identity.target !== target)
    throw new Error(`构建目录不属于本目标，拒绝覆盖：${directory}`);
}

async function removeOwned(directory: string, target: string): Promise<void> {
  if (!await exists(directory)) return;
  if (!inside(dirname(target), directory)) throw new Error('构建清理目录越界');
  await owned(directory, target);
  await assertReleaseReceiptsSettled(join(directory, 'releases'));
  await rm(directory, { recursive: true });
}

async function moveOwned(directory: string, destination: string, signal?: AbortSignal): Promise<void> {
  const identity = await lstat(directory);
  for (let attempt = 0; ; attempt += 1) {
    signal?.throwIfAborted();
    const current = await lstat(directory);
    if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== identity.dev || current.ino !== identity.ino ||
        await realpath(directory) !== directory || await exists(destination))
      throw new Error('批次提交路径身份已变化，保留原目录待核对');
    try { await rename(directory, destination); return; }
    catch (error) {
      if (!object(error) || !['EPERM', 'EBUSY', 'EACCES'].includes(String(error.code)) || attempt >= 6) throw error;
      await delay(25 * 2 ** attempt, undefined, signal === undefined ? {} : { signal });
    }
  }
}

export function relocateWorkspacePath(path: string, from: string, to: string): string {
  if (!inside(from, path)) throw new Error(`构建报告路径越界：${path}`);
  return join(to, relative(from, path));
}

export async function resetWorkspaceResumeInputs(work: string): Promise<string> {
  const directory = join(work, 'resume-inputs');
  if (await exists(directory)) {
    await ordinaryTree(directory);
    if (!inside(work, directory)) throw new Error('接续输入清理越界');
    await rm(directory, { recursive: true });
  }
  return directory;
}

export async function withWorkspaceRelease<Result>(options: {
  readonly frontend: string; readonly output?: string; readonly resume?: boolean; readonly signal?: AbortSignal;
}, action: (work: string, output: string) => Promise<Result>): Promise<Result> {
  const target = workspaceBuildOutput(options.frontend, options.output);
  return withWorkspaceBuildDirectory(resolve(options.frontend, '..'), target, async (output) => {
    const staging = join(dirname(output), `.${basename(output)}-staging`);
    const previous = join(dirname(output), `.${basename(output)}-previous`);
    if (await exists(previous)) {
      await owned(previous, output);
      if (!(await readdir(output)).length) { await rmdir(output); await moveOwned(previous, output); }
      else if (await exists(join(output, 'build-report.json'))) {
        await owned(output, output);
        await removeOwned(previous, output);
      }
      else throw new Error(`既有交付回滚尚未完成，请先核对：${previous}`);
    }
    if ((await readdir(output)).length) await owned(output, output);
    let work = staging;
    if (options.resume) {
      if (!await exists(staging)) work = output;
      await owned(work, output);
      if (await exists(join(work, 'build-report.json'))) throw new Error('此批发行已完成，不重复接续');
      await readFile(join(work, 'build-failure.json'));
    } else {
      await assertReleaseReceiptsSettled(join(output, 'releases'));
      await removeOwned(staging, output);
      await mkdir(staging);
      await writeFile(join(staging, marker), JSON.stringify({ formatVersion: 1, target: output }) + '\n', { flag: 'wx' });
    }
    const result = await action(work, output);
    await ordinaryTree(work);
    if (work === output) { await assertReleaseReceiptsSettled(join(work, 'releases')); return result; }
    let committed = false;
    try {
      options.signal?.throwIfAborted();
      for (const receipt of await assertReleaseReceiptsSettled(join(work, 'releases'))) await rm(receipt);
      for (const receipt of await assertReleaseReceiptsSettled(join(output, 'releases'))) await rm(receipt);
      if ((await readdir(output)).length) await moveOwned(output, previous, options.signal);
      else await rmdir(output);
      await moveOwned(work, output, options.signal);
      committed = true;
    }
    catch (error) {
      if (!await exists(output) && await exists(previous)) await moveOwned(previous, output);
      if (!committed && await exists(work)) {
        await rm(join(work, 'build-report.json'), { force: true });
        await writeFile(join(work, options.resume ? 'resume-failure.json' : 'build-failure.json'), JSON.stringify({ state: 'failed',
          message: error instanceof Error ? error.message : '交付替换未完成' }, null, 2) + '\n');
      }
      throw error;
    }
    await removeOwned(previous, output);
    return result;
  });
}
