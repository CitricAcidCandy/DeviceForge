import { lstat, mkdir, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { withBuildDirectory } from './build-directory.mjs';
import { readJson } from '../cli/src/paths.mjs';
import { checkOutputDirectory, directoryIdentity, optionalStat, sameIdentity } from '../cli/src/plugin-authoring/output.mjs';

const marker = '.deviceforge-build.json';

async function ordinaryTree(directory, identity) {
  const state = await checkOutputDirectory(directory, identity);
  for (const name of await readdir(directory)) {
    const path = join(directory, name), entry = await lstat(path);
    if (entry.isSymbolicLink()) throw new Error('构建目录内部禁止链接或junction');
    if (entry.isDirectory()) await ordinaryTree(path, directoryIdentity(entry));
    else if (!entry.isFile() || await realpath(path) !== path) {
      throw new Error('构建目录内部必须为普通文件，禁止真实路径跳转');
    }
  }
  await checkOutputDirectory(directory, directoryIdentity(state));
  return directoryIdentity(state);
}

async function owned(directory, owner, expected) {
  if (!await optionalStat(directory)) return null;
  const identity = await ordinaryTree(directory, expected?.identity);
  if (expected?.empty && !(await readdir(directory)).length) return { identity, empty: true };
  const value = await readJson(join(directory, marker));
  if (value.owner !== owner || value.format_version !== 1) throw new Error('构建目录归属不符');
  await checkOutputDirectory(directory, identity);
  return { identity, empty: false };
}

export async function publishBuildDirectory({ root, destination, owner }, build, {
  rename: move = rename, delay: wait = delay,
} = {}) {
  if (typeof owner !== 'string' || !owner.trim()) throw new Error('构建目录必须声明非空归属');
  return withBuildDirectory(root, destination, async (target) => {
    const parent = dirname(target);
    const parentIdentity = directoryIdentity(await checkOutputDirectory(parent));
    const stage = join(parent, `.${basename(target)}.stage`);
    const previous = join(parent, `.${basename(target)}.previous`);
    const check = async (path, expected) => {
      if (![target, stage, previous].includes(path)) throw new Error('构建目录操作路径越界');
      await checkOutputDirectory(parent, parentIdentity);
      const current = await owned(path, owner, expected);
      if (!current) throw new Error('原构建目录已不存在，拒绝认领');
      return current;
    };
    const remove = async (path, expected) => {
      if (![stage, previous].includes(path)) throw new Error('构建清理路径越界');
      await check(path, expected);
      await checkOutputDirectory(path, expected.identity);
      await rm(path, { recursive: true });
    };
    const moveOwned = async (source, destination, expected) => {
      for (let attempt = 0; ; attempt++) {
        await check(source, expected);
        if (await optionalStat(destination)) throw new Error('构建提交目标已存在，保留现场且不覆盖');
        try { await move(source, destination); }
        catch (error) {
          const before = await optionalStat(source), after = await optionalStat(destination);
          if (!before && after && sameIdentity(after, expected.identity)) {
            await check(destination, expected);
            return;
          }
          if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code) || attempt >= 6) throw error;
          await wait(25 * 2 ** attempt);
          continue;
        }
        await check(destination, expected);
        return;
      }
    };
    const original = await check(target, { empty: true });
    if (await owned(previous, owner)) throw new Error(`构建备份尚待核对，未覆盖：${previous}`);
    const abandoned = await owned(stage, owner);
    if (abandoned) await remove(stage, abandoned);
    await mkdir(stage);
    const candidate = { identity: directoryIdentity(await checkOutputDirectory(stage)), empty: false };
    let committed = false;
    let backedUp = false;
    let failure;
    try {
      await writeFile(join(stage, marker), JSON.stringify({ format_version: 1, owner }), { flag: 'wx' });
      const result = await build(stage, target);
      await check(stage, candidate);
      await check(target, original);
      await moveOwned(target, previous, original);
      backedUp = true;
      try { await moveOwned(stage, target, candidate); committed = true; }
      catch (error) {
        if (await optionalStat(target)) throw error;
        try { await moveOwned(previous, target, original); backedUp = false; }
        catch (recovery) { throw new AggregateError([error, recovery], '组合提交失败且旧交付恢复未确认，保留固定目录'); }
        throw error;
      }
      if (backedUp) {
        await remove(previous, original);
        backedUp = false;
      }
      return result;
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      if (!committed && !backedUp && await optionalStat(stage)) {
        try { await remove(stage, candidate); }
        catch (cleanup) {
          if (!failure) throw cleanup;
          throw new AggregateError([failure, cleanup], `构建失败且暂存未清理：${cleanup.message}`, { cause: failure });
        }
      }
    }
  });
}
