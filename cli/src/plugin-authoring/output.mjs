import { lstat, mkdir, readdir, realpath, rm, rmdir } from 'node:fs/promises';
import { basename, dirname, join, parse, resolve } from 'node:path';

export const directoryIdentity = (stat) => ({ dev: stat.dev, ino: stat.ino });
export const sameIdentity = (stat, identity) => stat.dev === identity.dev && stat.ino === identity.ino;

export function outputPaths(target) {
  target = resolve(target);
  if (target === dirname(target)) throw new Error('输出目录不能是文件系统根目录');
  const staging = join(dirname(target), `.${basename(target)}.deviceforge-pack`);
  return { target, staging, rollback: `${staging}.rollback`, receipt: `${staging}.json`,
    pending: `${staging}.json.next`, lock: `${staging}.lock` };
}

export async function optionalStat(path) {
  try { return await lstat(path); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}

export async function checkedDirectory(path) {
  path = resolve(path);
  const root = parse(path).root;
  let current = root;
  for (const segment of path.slice(root.length).split(/[\\/]/u).filter(Boolean)) {
    current = join(current, segment);
    const stat = await lstat(current);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('输出真实路径不得含链接、junction或非目录');
  }
  return realpath(path);
}

export async function checkOutputDirectory(path, identity) {
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink() || await checkedDirectory(path) !== path ||
      identity && !sameIdentity(stat, identity)) throw new Error('输出目录真实路径或inode身份已改变');
  return stat;
}

export async function withOutputLock(target, operation) {
  outputPaths(target);
  const parent = await checkedDirectory(dirname(resolve(target)));
  const parentIdentity = directoryIdentity(await lstat(parent));
  const output = outputPaths(join(parent, basename(resolve(target))));
  try { await mkdir(output.lock); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw Object.assign(new Error('同一输出目录正在打包或提交，或上次锁尚未确认回收'), { code: 'EBUSY' });
  }
  const identity = directoryIdentity(await lstat(output.lock));
  output.check = async () => {
    await checkOutputDirectory(output.lock, identity);
    if ((await readdir(output.lock)).length) throw new Error('输出锁包含非归属成员');
    await checkOutputDirectory(parent, parentIdentity);
  };
  try { await output.check(); return await operation(output); }
  finally { await output.check(); await rmdir(output.lock); }
}

export async function removeOutputDirectory(output, path, identity, verify) {
  if (![output.staging, output.rollback].includes(path)) throw new Error('打包清理路径越界');
  await output.check();
  await checkOutputDirectory(path, identity);
  await verify(path);
  await checkOutputDirectory(path, identity);
  await rm(path, { recursive: true });
}
