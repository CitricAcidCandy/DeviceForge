import { lstat, mkdir, open, realpath, rm } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { inside } from '../cli/src/paths.mjs';

export async function buildDirectory(root, directory) {
  root = resolve(root);
  directory = resolve(directory);
  const artifacts = join(root, 'artifacts');
  if (!relative(artifacts, directory) || !inside(artifacts, directory))
    throw new Error('构建目录必须位于工程 artifacts 内，不能使用 artifacts 本身');
  const canonicalRoot = await realpath(root);
  let current = canonicalRoot;
  for (const part of relative(root, directory).split(sep)) {
    current = join(current, part);
    try {
      await mkdir(current);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink())
      throw new Error('构建路径必须由普通目录组成，禁止链接跳转');
  }
  const canonical = await realpath(current);
  if (!inside(join(canonicalRoot, 'artifacts'), canonical)) throw new Error('构建目录真实路径越界');
  return canonical;
}

export async function resetBuildDirectory(root, directory) {
  directory = await buildDirectory(root, directory);
  await rm(directory, { recursive: true, force: true });
  await mkdir(directory);
  return directory;
}

export async function withBuildDirectory(root, directory, build, { reset = false } = {}) {
  directory = await buildDirectory(root, directory);
  const lockPath = join(dirname(directory), `.${basename(directory)}.lock`);
  let lock;
  try {
    lock = await open(lockPath, 'wx');
  } catch (error) {
    if (error.code === 'EEXIST')
      throw new Error(`构建目录正在使用：${directory}；确认原构建已退出后再清理 ${lockPath}`);
    throw error;
  }
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid }));
    if (reset) await resetBuildDirectory(root, directory);
    return await build(directory);
  } finally {
    await lock.close();
    await rm(lockPath, { force: true });
  }
}
