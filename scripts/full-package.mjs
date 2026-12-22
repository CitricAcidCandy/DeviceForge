import { constants, createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { copyFile, glob, lstat, mkdir, open, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { createInflateRaw } from 'node:zlib';
import { inside, packagePath, regularFile } from '../cli/src/paths.mjs';
import { archiveMembers } from './plugin-releases/archive.mjs';
import { readAt } from './plugin-releases/archive-common.mjs';
import { closeArchiveInput } from './plugin-releases/archive-close.mjs';
import { OFFLINE_LIMIT, relativePath, releaseResources } from './plugin-releases/contract.mjs';
import { assertWithin, measureFile, readJson } from './plugin-releases/io.mjs';
import { digestBytes, jsonBytes, verifyReleaseDirectory } from './plugin-releases/pack.mjs';
import { planPublication } from './plugin-releases/publish.mjs';
import { localProjectDirectories, localProjectExclusions } from './local-project-directories.mjs';
import { validateDistributionConfiguration } from './distribution-metadata.mjs';

const fail = (condition, message) => {
  if (!condition) throw new Error(message);
};

export async function copyPackageSources(sourceRoot, destination) {
  sourceRoot = resolve(sourceRoot);
  destination = resolve(destination);
  const pkg = await readJson(join(sourceRoot, 'package.json'));
  validateDistributionConfiguration(
    await readJson(await regularFile(sourceRoot, 'distribution.manifest.json')),
  );
  fail(
    pkg.name === '@deviceforge/cli' && typeof pkg.version === 'string' && pkg.version,
    '源码必须保留官方 CLI 身份和版本',
  );
  fail(Array.isArray(pkg.files) && pkg.files.length > 0, '源码缺少 package.json.files');
  fail(pkg.scripts?.prepack === 'node scripts/verify-package.mjs', '源码缺少标准 npm prepack 门禁');
  const files = new Set();
  const collect = async (path) => {
    if (path === 'runtime' || path.startsWith('runtime/')) return;
    const source = packagePath(sourceRoot, path);
    fail(!inside(destination, source), '源码发行清单不能包含本轮输出目录');
    await assertWithin(sourceRoot, source);
    const info = await lstat(source);
    fail(!info.isSymbolicLink(), '发行源码不能包含链接');
    if (info.isDirectory()) {
      for (const entry of await readdir(source)) {
        if (!localProjectDirectories.includes(entry.toLowerCase())) await collect(`${path}/${entry}`);
      }
    } else {
      fail(info.isFile(), '发行源码只能包含普通文件和目录');
      files.add(path);
    }
  };
  for (const pattern of pkg.files) {
    if (localProjectExclusions.includes(pattern)) continue;
    packagePath(sourceRoot, pattern);
    if (pattern === 'runtime' || pattern.startsWith('runtime/')) continue;
    let matched = false;
    for await (const path of glob(pattern, { cwd: sourceRoot })) {
      await collect(path.split(sep).join('/'));
      matched = true;
    }
    fail(matched, `发行清单没有匹配文件：${pattern}`);
  }
  for (const path of [
    'package.json',
    'README.md',
    'distribution.manifest.json',
    'scripts/verify-package.mjs',
    'scripts/distribution-metadata.mjs',
  ])
    await collect(path);
  await mkdir(destination);
  for (const path of files) {
    const target = packagePath(destination, path);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(await regularFile(sourceRoot, path), target, constants.COPYFILE_EXCL);
  }
  const copied = await readJson(join(destination, 'package.json'));
  fail(copied.name === pkg.name && copied.version === pkg.version, 'CLI 副本身份或版本发生变化');
  return copied;
}

async function verifyZipClosure(archive, expected) {
  const members = await archiveMembers(archive, 'zip', { collect: false });
  fail(
    members.size === expected.size &&
      [...members].every(
        ([name, entry]) => expected.has(name) && expected.get(name).size === entry.size,
      ),
    'ZIP 闭包成员或大小与发布目录不一致',
  );
  const input = await open(archive, 'r');
  try {
    const info = await input.stat(),
      start = Math.max(0, info.size - 65557);
    const tail = await readAt(input, start, info.size - start);
    let end = tail.length - 22;
    while (end >= 0 && tail.readUInt32LE(end) !== 0x06054b50) end--;
    fail(end >= 0, 'ZIP 缺少已校验的中央目录');
    let cursor = tail.readUInt32LE(end + 16);
    for (let index = 0; index < tail.readUInt16LE(end + 10); index++) {
      const header = await readAt(input, cursor, 46),
        length = header.readUInt16LE(28);
      const name = (await readAt(input, cursor + 46, length)).toString('utf8');
      cursor += 46 + length + header.readUInt16LE(30) + header.readUInt16LE(32);
      if (name.endsWith('/')) continue;
      const localStart = header.readUInt32LE(42),
        local = await readAt(input, localStart, 30);
      const content = localStart + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
      const packed = header.readUInt32LE(20),
        hash = createHash('sha256');
      const stream = packed
        ? createReadStream(archive, { start: content, end: content + packed - 1 })
        : null;
      const inflate = header.readUInt16LE(10) === 8 ? createInflateRaw() : null;
      if (stream && inflate) {
        stream.on('error', (error) => inflate.destroy(error));
        stream.pipe(inflate);
      }
      let size = 0;
      try {
        for await (const chunk of (stream && inflate ? inflate : stream) ?? []) {
          size += chunk.length;
          fail(size <= expected.get(name).size, 'ZIP 成员正文超过发布声明');
          hash.update(chunk);
        }
      } finally {
        inflate?.destroy();
        await closeArchiveInput(stream);
      }
      fail(
        size === expected.get(name).size && hash.digest('hex') === expected.get(name).sha256,
        `ZIP 成员正文与发布目录不一致：${name}`,
      );
    }
  } finally {
    await input.close();
  }
}

async function verifyZipFile(path, expected) {
  const measured = await measureFile(path, OFFLINE_LIMIT);
  fail(
    measured.size === expected.size && measured.sha256 === expected.sha256,
    '插件 ZIP 大小或摘要不符',
  );
  return measured;
}

export async function assembleBundledPlugins({ runtime, releases, exclude = [], copy = copyFile }) {
  runtime = resolve(runtime);
  fail(Array.isArray(releases) && releases.length > 0, '完整发行缺少官方插件发布结果');
  const manifestPath = join(runtime, 'manifest.json'),
    manifest = await readJson(manifestPath);
  fail(
    manifest.format_version === 1 &&
      manifest.profile === 'release' &&
      manifest.platforms?.length === 1 &&
      manifest.platforms[0].platform === 'win32' &&
      manifest.platforms[0].arch === 'x64' &&
      manifest.bundled_plugins === undefined,
    '完整发行要求未组装插件的 win32-x64 release 运行包',
  );
  const identities = new Set(),
    componentIdentities = new Set(),
    checked = [];
  for (const report of releases) {
    fail(
      report && typeof report.id === 'string' && !identities.has(report.id),
      '官方插件身份重复或无效',
    );
    identities.add(report.id);
    relativePath(`plugins/${report.id}.zip`);
    fail(report.platform === 'win32-x64', '官方插件发布平台不符');
    const archive = resolve(report.archive),
      directory = dirname(archive);
    const verified = await verifyReleaseDirectory(directory);
    await assertWithin(directory, archive);
    const bytes = await readFile(join(directory, 'release.json'));
    fail(
      verified.manifest.id === report.id &&
        verified.manifest.version === report.version &&
        digestBytes(bytes) === report.revision,
      '官方插件 release 身份、版本或修订不符',
    );
    const resources = releaseResources(verified.manifest);
    const components = verified.manifest.components.map(({ id, kind, version }) => ({
      id,
      kind,
      version,
    }));
    for (const component of components) {
      fail(!componentIdentities.has(component.id), '官方插件组件归属重复');
      componentIdentities.add(component.id);
    }
    if (report.components !== undefined)
      fail(
        JSON.stringify(report.components) === JSON.stringify(components),
        '官方插件报告组件归属与真实闭包不符',
      );
    fail(
      resources.every((item) => ['win32-x64', 'any'].includes(item.platform)),
      '官方发布闭包含其他平台',
    );
    const expected = new Map([
      ['release.json', { size: bytes.length, sha256: digestBytes(bytes) }],
      ...resources.map((item) => [item.path, item]),
    ]);
    let market;
    try {
      market = await regularFile(directory, 'market.json');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (market) {
      await planPublication({ directory, market, server: 'http://127.0.0.1' });
      expected.set('market.json', await measureFile(market, 256 * 1024));
    }
    await verifyZipFile(archive, report);
    await verifyZipClosure(archive, expected);
    checked.push({
      archive,
      item: {
        id: report.id,
        version: report.version,
        revision: report.revision,
        path: `plugins/${report.id}.zip`,
        size: report.size,
        sha256: report.sha256,
        components,
      },
    });
  }
  const selected = checked.filter(({ item }) => !exclude.includes(item.id));
  fail(selected.length > 0, '完整发行不能排除全部插件');
  const index = { format_version: 1, plugins: selected.map(({ item }) => item) };
  const indexPath = join(runtime, 'bundled-plugins.json');
  fail(jsonBytes(index).length <= 65536, '随附插件索引超过64KiB');
  try {
    await lstat(indexPath);
    throw new Error('随附插件索引已存在，禁止覆盖');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await mkdir(join(runtime, 'plugins'));
  for (const { archive, item } of selected) {
    const target = packagePath(runtime, item.path);
    await copy(archive, target, constants.COPYFILE_EXCL);
    await verifyZipFile(await regularFile(runtime, item.path), item);
  }
  await writeFile(indexPath, jsonBytes(index), { flag: 'wx' });
  const copied = await readJson(indexPath, 65536);
  fail(JSON.stringify(copied) === JSON.stringify(index), '随附插件索引副本与组装结果不一致');
  for (const item of copied.plugins)
    await verifyZipFile(await regularFile(runtime, item.path), item);
  await writeFile(
    manifestPath,
    jsonBytes({ ...manifest, bundled_plugins: 'bundled-plugins.json' }),
  );
  return index;
}
