import { lstat, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { measureFile, verifyFile } from '../../../scripts/plugin-releases/io.mjs';
import { verifyReleaseDirectory } from '../../../scripts/plugin-releases/pack.mjs';
import { readJson } from '../paths.mjs';
import { checkOutputDirectory, directoryIdentity, sameIdentity } from './output.mjs';

export const ownerName = '.deviceforge-pack-owner.json';
export const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

export async function snapshot(root, signal, excluded = null, allowEmpty = false) {
  const entries = [];
  async function walk(directory, depth = 0) {
    signal?.throwIfAborted();
    if (depth > 16) throw new Error('发布暂存目录层级过深');
    const names = (await readdir(directory)).sort();
    if (depth > 0 && !names.length && !allowEmpty) throw new Error('发布目录存在非归属空目录');
    for (const name of names) {
      const path = join(directory, name), stat = await lstat(path);
      if (stat.isSymbolicLink()) throw new Error('发布暂存不得含链接或junction');
      if (stat.isDirectory()) await walk(path, depth + 1);
      else if (stat.isFile()) {
        if (entries.length >= 4096) throw new Error('发布暂存成员过多');
        if (path !== join(root, excluded ?? ''))
          entries.push({ name: path.slice(root.length + 1).replaceAll('\\', '/'), ...(await measureFile(path)) });
      } else throw new Error('发布暂存含特殊文件');
    }
  }
  await walk(root);
  return entries;
}

export async function verifyDelivery(directory, target, report) {
  const { manifest } = await verifyReleaseDirectory(directory);
  if (manifest.id !== report.id || manifest.version !== report.version ||
      !same(await readJson(join(directory, 'pack-report.json'), 1024 * 1024), report) ||
      typeof report.archive !== 'string' || dirname(report.archive) !== target ||
      !/^[a-z0-9._+-]+\.zip$/u.test(basename(report.archive)))
    throw new Error('准备报告与最终发布身份不一致');
  await verifyFile(join(directory, basename(report.archive)), { size: report.size, sha256: report.sha256 });
}

export async function sealOwnership(staging, target, source, report, signal) {
  const stat = await checkOutputDirectory(staging);
  await writeFile(join(staging, ownerName), JSON.stringify({ formatVersion: 1, target, source,
    id: report.id, platform: report.platform, identity: directoryIdentity(stat),
    files: await snapshot(staging, signal) }, null, 2) + '\n', { flag: 'wx' });
}

export async function ownedDelivery(directory, expected, signal) {
  const stat = await checkOutputDirectory(directory);
  const owner = await readJson(join(directory, ownerName), 1024 * 1024);
  if (owner.formatVersion !== 1 || owner.target !== expected.target || !owner.identity ||
      !sameIdentity(stat, owner.identity) || !Array.isArray(owner.files) ||
      ['id', 'platform', 'source'].some((key) => expected[key] !== undefined && owner[key] !== expected[key]))
    throw new Error('输出目录不属于本命令原目标，拒绝覆盖');
  if (!same(await snapshot(directory, signal, ownerName), owner.files))
    throw new Error('输出目录包含已改变或非归属成员，拒绝覆盖');
  const report = JSON.parse(await readFile(join(directory, 'pack-report.json'), 'utf8'));
  if (report.id !== owner.id || report.platform !== owner.platform) throw new Error('输出归属与报告身份不一致');
  await verifyDelivery(directory, expected.target, report);
  return { identity: directoryIdentity(stat), report, files: await snapshot(directory, signal) };
}

export async function verifyDescriptor(directory, target, descriptor, signal) {
  await checkOutputDirectory(directory, descriptor.identity);
  if (!same(await snapshot(directory, signal), descriptor.files)) throw new Error('准备文件或成员已改变');
  await verifyDelivery(directory, target, descriptor.report);
  const owned = await ownedDelivery(directory, { target, id: descriptor.report.id, platform: descriptor.report.platform }, signal);
  if (!same(owned.files, descriptor.files)) throw new Error('准备回执与归属不一致');
}
