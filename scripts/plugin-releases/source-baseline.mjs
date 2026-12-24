import { createHash } from 'node:crypto';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { localProjectDirectories } from '../local-project-directories.mjs';

const excluded = new Set(['target', 'artifacts', 'node_modules', 'dist', 'docs', 'tests', 'test', '.git', ...localProjectDirectories]);
const order = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const digest = (files) => createHash('sha256').update(JSON.stringify(files)).digest('hex');
const sameFile = (left, right) => left.dev === right.dev && left.ino === right.ino &&
  left.size === right.size && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;

async function regular(path) {
  const state = await lstat(path);
  if (state.isSymbolicLink()) throw new Error(`发行源码基线拒绝链接：${path}`);
  return state;
}

async function hashFile(path) {
  const initial = await regular(path);
  if (!initial.isFile()) throw new Error(`发行源码基线只接受普通文件：${path}`);
  const file = await open(path, 'r');
  try {
    if (!sameFile(initial, await file.stat())) throw new Error(`采集期间源码身份变化，不签发或复用旧批：${path}`);
    const hash = createHash('sha256');
    if (initial.size <= 1024 * 1024) hash.update(await file.readFile());
    else for await (const chunk of file.createReadStream({ autoClose: false })) hash.update(chunk);
    if (!sameFile(initial, await file.stat()) || !sameFile(initial, await regular(path)))
      throw new Error(`采集期间源码变化，不签发或复用旧批：${path}`);
    return hash.digest('hex');
  } finally { await file.close(); }
}

export async function releaseSourceBaseline(root) {
  root = resolve(root);
  const state = await regular(root);
  if (!state.isDirectory() || resolve(await realpath(root)) !== root)
    throw new Error('发行源码基线根路径必须为无链接的普通目录');
  const files = [];
  async function add(path) { files.push({ path, sha256: await hashFile(join(root, path)) }); }
  async function walk(path, extensions, recursive = true) {
    const directory = join(root, path), state = await regular(directory);
    if (!state.isDirectory()) throw new Error(`发行源码基线目录无效：${path}`);
    const local = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const name = `${path}/${entry.name}`;
      if (entry.isSymbolicLink()) throw new Error(`发行源码基线拒绝链接：${name}`);
      if (excluded.has(entry.name.toLowerCase())) continue;
      if (entry.isDirectory()) { if (recursive) await walk(name, extensions); }
      else if (entry.isFile()) {
        if (!extensions || extensions.some((extension) => entry.name.endsWith(extension))) local.push(name);
      } else throw new Error(`发行源码基线拒绝特殊文件：${name}`);
    }
    // 限制同时打开的文件数，仍逐个检查文件身份与内容摘要，最终按路径排序。
    for (let i = 0; i < local.length; i += 8) await Promise.all(local.slice(i, i + 8).map(add));
  }
  for (const directory of ['backend', 'frontend', 'cli', 'resource-server', 'examples', 'examples/browser-debugger']) {
    if (!(await regular(join(root, directory))).isDirectory()) throw new Error(`发行源码基线目录无效：${directory}`);
  }
  for (const path of ['package.json', 'package-lock.json', 'backend/Cargo.lock', 'backend/Cargo.toml',
    'frontend/package.json', 'frontend/package-lock.json', 'frontend/vite.config.ts',
    'resource-server/Cargo.toml', 'resource-server/Cargo.lock']) await add(path);
  // 插件可以导入静态资源或通过 include_bytes! 嵌入任意文件。
  for (const path of ['backend/crates', 'backend/plugins', 'frontend/plugins']) await walk(path);
  if ((await readdir(join(root, 'frontend'))).includes('sdk-artifacts'))
    await walk('frontend/sdk-artifacts', ['.tgz']);
  await walk('frontend/src', ['.ts', '.tsx', '.json', '.css']);
  await walk('frontend/scripts', ['.ts', '.tsx', '.json']);
  await walk('examples/browser-debugger/src', ['.ts', '.tsx', '.json', '.css']);
  await walk('examples/browser-debugger', ['.json', '.ts', '.mts', '.cts', '.mjs', '.js', '.cjs'], false);
  await walk('resource-server/src', ['.rs']);
  await walk('scripts', ['.mjs']);
  await walk('cli/src', ['.mjs']);
  await walk('cli/bin', ['.mjs']);
  files.sort((left, right) => order(left.path, right.path));
  return { files, digest: digest(files) };
}

export async function assertReleaseSourceBaseline(root, expected) {
  if (!expected || typeof expected !== 'object' || !Array.isArray(expected.files) ||
      typeof expected.digest !== 'string' || !/^[a-f0-9]{64}$/u.test(expected.digest))
    throw new Error('缺少有效源码基线，不签发或复用旧批');
  const files = [];
  for (const entry of expected.files) {
    if (!entry || typeof entry !== 'object' || typeof entry.path !== 'string' || typeof entry.sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/u.test(entry.sha256) || entry.path.includes('\\') || entry.path.includes('\0') ||
        entry.path.split('/').some((part) => !part || part === '.' || part === '..') ||
        entry.path.includes(':') || files.length && order(files.at(-1).path, entry.path) >= 0)
      throw new Error('源码基线成员无效或未排序，不签发或复用旧批');
    files.push({ path: entry.path, sha256: entry.sha256 });
  }
  if (digest(files) !== expected.digest) throw new Error('源码基线摘要不符，不签发或复用旧批');
  let current;
  try { current = await releaseSourceBaseline(root); }
  catch (cause) { throw new Error('发行源码无法复核，不签发或复用旧批', { cause }); }
  if (current.digest !== expected.digest) {
    const before = new Map(files.map((entry) => [entry.path, entry.sha256]));
    const after = new Map(current.files.map((entry) => [entry.path, entry.sha256]));
    const changes = [...new Set([...before.keys(), ...after.keys()])].sort(order)
      .filter((path) => before.get(path) !== after.get(path))
      .map((path) => `${before.has(path) ? after.has(path) ? '修改' : '删除' : '新增'} ${path}`);
    throw new Error(`发行源码发生变化，不签发或复用旧批：${changes.slice(0, 8).join('；')}${changes.length > 8 ? '；其余变化略' : ''}`);
  }
  return current;
}
