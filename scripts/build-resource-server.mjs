import { execFileSync } from 'node:child_process';
import { copyFile, lstat, rm, rmdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDirectory, withBuildDirectory } from './build-directory.mjs';
import { atomicRename, regularFile } from '../cli/src/paths.mjs';

const defaultRoot = fileURLToPath(new URL('../', import.meta.url));

export async function buildResourceServer({
  root = defaultRoot,
  debug = false,
  execute = execFileSync,
} = {}) {
  root = resolve(root);
  return withBuildDirectory(root, join(root, 'artifacts/resource-server'), async (directory) => {
    const profile = debug ? 'debug' : 'release';
    const filename = `deviceforge-resource-server${process.platform === 'win32' ? '.exe' : ''}`;
    const output = await buildDirectory(root, join(directory, profile));
    const executable = join(output, filename);
    const backupDirectory = await buildDirectory(root, join(directory, `.${profile}-backup`));
    const backup = join(backupDirectory, filename);
    try {
      await lstat(backup);
      throw new Error('市场程序备份尚未恢复，拒绝覆盖');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    let hadPrevious = false;
    try {
      const previous = await regularFile(output, filename);
      await copyFile(previous, backup);
      hadPrevious = true;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    try {
      await execute(
        'cargo',
        [
          'build',
          '--locked',
          '--manifest-path',
          join(root, 'resource-server/Cargo.toml'),
          '--target-dir',
          directory,
          ...(debug ? [] : ['--release']),
        ],
        { cwd: root, stdio: 'inherit', windowsHide: true },
      );
      await regularFile(output, filename);
    } catch (error) {
      await rm(executable, { force: true });
      if (hadPrevious) await atomicRename(backup, executable);
      await rmdir(backupDirectory);
      throw error;
    }
    if (hadPrevious) await rm(backup);
    await rmdir(backupDirectory);
    console.log(`市场程序已生成：${executable}`);
    return executable;
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.slice(2).some((value) => value !== '--debug'))
    throw new Error('市场构建只支持可选 --debug');
  buildResourceServer({ debug: process.argv.includes('--debug') }).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
