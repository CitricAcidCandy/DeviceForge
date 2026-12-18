import { lstat, mkdir, readdir, rm } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { atomicRename, inside } from '../cli/src/paths.mjs';
import { buildDirectory, withBuildDirectory } from './build-directory.mjs';

export async function ordinaryDirectory(root, directory) {
  root = resolve(root);
  directory = resolve(directory);
  if (directory === root || !inside(root, directory))
    throw new Error('发行目录必须在工程内，不能使用工程根目录');
  let current = root;
  for (const part of ['', ...relative(root, directory).split(sep)]) {
    current = join(current, part);
    await mkdir(current, { recursive: false }).catch((error) => {
      if (error.code !== 'EEXIST') throw error;
    });
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink())
      throw new Error('发行路径必须由普通目录组成，禁止链接跳转');
  }
  return directory;
}

export async function removeBuildTree(root, directory) {
  directory = await buildDirectory(root, directory);
  const inspect = async (path) => {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile()))
        throw new Error('发行清理目录中包含链接或非普通成员');
      if (entry.isDirectory()) await inspect(join(path, entry.name));
    }
  };
  await inspect(directory);
  await rm(directory, { recursive: true, force: true });
}

export async function withReleaseDirectory(
  root,
  destination,
  build,
  { stagingRoot, move = atomicRename } = {},
) {
  root = resolve(root);
  destination = resolve(destination);
  const isRuntime = destination === join(root, 'runtime');
  if (
    !isRuntime &&
    (destination === join(root, 'artifacts') || !inside(join(root, 'artifacts'), destination))
  )
    throw new Error('发行目标必须位于 artifacts 内或为工程 runtime');
  const staging = resolve(
    stagingRoot ??
      (isRuntime
        ? join(root, 'artifacts/runtime-staging/build')
        : join(dirname(destination), `${basename(destination)}.staging`)),
  );
  const backup = isRuntime
    ? join(root, 'artifacts/runtime-staging/backup')
    : join(dirname(staging), `${basename(staging)}.backup`);
  if (
    [staging, backup].some((path) => inside(destination, path) || inside(path, destination)) ||
    inside(staging, backup) ||
    inside(backup, staging)
  )
    throw new Error('发行目标、暂存和备份目录不能重叠');
  await ordinaryDirectory(root, destination);
  return withBuildDirectory(
    root,
    isRuntime ? join(root, 'artifacts/runtime-staging') : destination,
    () =>
      withBuildDirectory(root, staging, async () => {
        await ordinaryDirectory(root, dirname(backup));
        try {
          await lstat(backup);
          throw new Error(`发行备份尚未恢复，拒绝覆盖：${backup}`);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        await removeBuildTree(root, staging);
        await mkdir(staging);
        let backedUp = false;
        let committed = false;
        try {
          const result = await build(staging, destination);
          await ordinaryDirectory(root, destination);
          await ordinaryDirectory(root, staging);
          await move(destination, backup);
          backedUp = true;
          try {
            await move(staging, destination);
            committed = true;
          } catch (error) {
            await move(backup, destination);
            backedUp = false;
            throw error;
          }
          return result;
        } finally {
          if (!committed) await removeBuildTree(root, staging);
          if (committed && backedUp) await removeBuildTree(root, backup);
        }
      }),
  );
}

export async function publishBuildFiles(root, staging, destination, files) {
  await ordinaryDirectory(root, destination);
  const backup = await buildDirectory(root, join(staging, 'previous-files'));
  if ((await readdir(backup)).length) throw new Error('原生插件备份尚未恢复');
  const moved = [];
  try {
    for (const name of files) {
      if (!name || basename(name) !== name) throw new Error('发行文件名不能包含目录');
      const source = join(staging, 'archives', name);
      const info = await lstat(source);
      if (!info.isFile() || info.isSymbolicLink()) throw new Error('发行源不是普通文件');
      const target = join(destination, name);
      let hadPrevious = false;
      try {
        const previous = await lstat(target);
        if (!previous.isFile() || previous.isSymbolicLink())
          throw new Error('发行目标不是普通文件');
        await atomicRename(target, join(backup, name));
        hadPrevious = true;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      const record = { name, hadPrevious, installed: false };
      moved.push(record);
      await atomicRename(source, target);
      record.installed = true;
    }
  } catch (error) {
    for (const { name, hadPrevious, installed } of moved.reverse()) {
      if (installed) await rm(join(destination, name));
      if (hadPrevious) await atomicRename(join(backup, name), join(destination, name));
    }
    throw error;
  }
  await removeBuildTree(root, backup);
}
