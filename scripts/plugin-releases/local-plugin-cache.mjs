// 仅用于本地独立 ZIP。完整发行仍要求同一批次的组件来源和源码基线。
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { inside } from '../../cli/src/paths.mjs';
import { buildDirectory } from '../build-directory.mjs';
import { measureFile, readJson, verifyFile } from './io.mjs';
import { OFFLINE_LIMIT } from './contract.mjs';
import { digestBytes, jsonBytes } from './pack.mjs';
import { releaseTools, resolveToolInventory } from './build-official-releases.mjs';

const digest = (value) => digestBytes(JSON.stringify(value));
const environment = (pattern) =>
  Object.entries(process.env)
    .filter(([key]) => pattern.test(key))
    .sort();

// 用内容而非时间戳判断。交付目录不排除任何文件，包含归属标记和旁置 TGZ。
function treeFiles(path, source = false) {
  const files = [];
  function walk(file, name) {
    const stat = lstatSync(file);
    if (stat.isDirectory()) {
      for (const part of readdirSync(file).sort()) {
        if (source && !name && ['node_modules', '.git', 'target'].includes(part)) continue;
        walk(join(file, part), name + '/' + part);
      }
    } else if (stat.isFile()) {
      files.push([name, file, stat.size]);
    } else throw new Error('本地打包拒绝链接或特殊文件 ' + file);
  }
  walk(path, '');
  return files;
}

async function outputDigest(directory) {
  const files = [];
  for (const [name, file, size] of treeFiles(directory)) {
    // 工具库存可能包含很大的依赖归档，逐个流式读取。
    if (size === 0 || size > OFFLINE_LIMIT) return null;
    files.push([name, await measureFile(file, OFFLINE_LIMIT)]);
  }
  return digest(files);
}

// 依赖按真实项目目录递归展开。多个插件共用同一个开发库时只读取一次。
export async function localPluginKeys(root, catalog, rust, inventory) {
  const { browsers, servers, groups } = catalog;
  const hashes = new Map();
  function input(path) {
    const file = resolve(root, path);
    if (!hashes.has(file)) {
      if (!inside(root, file) || realpathSync(file) !== file)
        throw new Error('本地打包输入越界或经过链接 ' + file);
      hashes.set(
        file,
        digest(
          treeFiles(file, true).map(([name, path]) => [name, digestBytes(readFileSync(path))]),
        ),
      );
    }
    return [relative(root, file), hashes.get(file)];
  }
  const common = digest([
    process.version,
    process.platform,
    process.arch,
    ...[
      'package-lock.json',
      'cli/src',
      'scripts/plugin-releases',
      ...readdirSync(join(root, 'scripts'))
        .filter((name) => name.endsWith('.mjs'))
        .sort()
        .map((name) => 'scripts/' + name),
    ].map(input),
  ]);
  const web = digest([
    environment(/^(NODE_ENV$|VITE_)/i),
    ...[
      'package.json',
      'package-lock.json',
      'scripts',
      'src/app/styles.css',
      'vite.config.ts',
      'node_modules/@deviceforge/plugin-sdk',
      'node_modules/@deviceforge/plugin-tools',
      'node_modules/@deviceforge/contracts',
    ].map((name) => input('frontend/' + name)),
  ]);
  const native = digest([
    rust.compiler,
    rust.version,
    environment(/^(RUST|CARGO_(PROFILE|TARGET|BUILD_RUST|ENCODED_RUSTFLAGS)|CC$|CFLAGS$)/i),
    ...[
      'package.json',
      'backend/Cargo.lock',
      'backend/Cargo.toml',
      'backend/crates/server/src/bin/validate-plugin.rs',
      ...[
        '.cargo/config.toml',
        '.cargo/config',
        'backend/.cargo/config.toml',
        'backend/.cargo/config',
      ].filter((name) => lstatSync(join(root, name), { throwIfNoEntry: false })),
    ].map(input),
  ]);
  const packages = new Map(rust.packages.map((pkg) => [dirname(pkg.manifest_path), pkg]));
  const stock = releaseTools(root, inventory, await resolveToolInventory(inventory), servers);
  const checked = new Set();
  async function serverKey(id) {
    const directory = join(root, 'backend/plugins', servers.find((s) => s.id === id).directory);
    const crates = new Map();
    function visit(path) {
      if (crates.has(path)) return;
      const pkg = packages.get(path);
      if (!pkg) throw new Error('缺少本地 Cargo 工作区成员 ' + path);
      crates.set(path, input(path));
      for (const dep of pkg.dependencies) if (dep.path && dep.kind !== 'dev') visit(dep.path);
    }
    visit(directory);
    const tools = [];
    const release = await readJson(join(directory, 'release.json'));
    for (const dependency of release.dependencies?.dependencies ?? release.tools ?? []) {
      const tool = Object.hasOwn(stock, dependency.id) && stock[dependency.id];
      if (!tool) continue;
      if (!checked.has(dependency.id)) {
        await verifyFile(tool.file, tool);
        checked.add(dependency.id);
      }
      tools.push([dependency.id, tool]);
    }
    return digest([native, [...crates.values()], tools]);
  }
  function browserKey(id) {
    const projects = new Map();
    function visit(path) {
      if (projects.has(path)) return;
      if (
        path !== join(root, 'cli/src/plugin-authoring/core') &&
        !inside(join(root, 'frontend/plugins'), path) &&
        !(path.endsWith('.tgz') && inside(join(root, 'frontend'), path))
      )
        throw new Error('公开依赖不属于当前前端发行范围 ' + path);
      projects.set(path, input(path));
      if (path.endsWith('.tgz')) return;
      const pkg = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'));
      for (const kind of ['dependencies', 'devDependencies', 'peerDependencies']) {
        for (const spec of Object.values(pkg[kind] ?? {})) {
          if (spec.startsWith('file:')) visit(resolve(path, spec.slice(5)));
        }
      }
    }
    visit(browsers.find((b) => b.id === id).directory);
    return digest([web, [...projects.values()]]);
  }
  const keys = new Map();
  for (const group of groups) {
    if (!/^[a-z0-9][a-z0-9._-]{0,98}$/.test(group.id)) throw new Error('插件发布 ID 无效');
    const parts = [];
    for (const id of group.servers) parts.push(await serverKey(id));
    if (group.browser) parts.push(browserKey(group.browser));
    keys.set(group.id, digest([common, group, parts]));
  }
  return keys;
}

const indexName = 'local-plugin-cache.json';
async function readIndex(root) {
  try {
    const index = await readJson(join(root, 'artifacts/build-cache', indexName));
    if (index?.format_version === 1 && Array.isArray(index.entries))
      return new Map(index.entries.map((entry) => [entry.id, entry]));
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError || error instanceof TypeError))
      throw error;
  }
  return new Map();
}

export async function localPluginPlan(root, catalog, inventory, { rust, fresh, log }) {
  const output = join(root, 'artifacts/plugins');
  const snapshot = () => localPluginKeys(root, catalog, rust, inventory);
  const keys = await snapshot();
  const index = fresh ? new Map() : await readIndex(root);
  const reused = new Map();
  const changed = [];
  for (const group of catalog.groups) {
    const { id } = group;
    const prior = index.get(id);
    const directory = join(output, id);
    if (prior?.key === keys.get(id)) {
      try {
        if (typeof prior.output === 'string' && (await outputDigest(directory)) === prior.output) {
          const report = await readJson(join(directory, 'pack-report.json'));
          if (report.id === id && report.archive === join(directory, 'plugin.zip'))
            reused.set(id, report);
        }
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    if (!reused.has(id)) changed.push(group);
  }
  log(
    '独立插件复用 ' +
      reused.size +
      ' 个，需构建 ' +
      changed.length +
      ' 个' +
      (changed.length ? '  ' + changed.map((group) => group.id).join('、') : ''),
  );
  async function finish(built) {
    const reports = catalog.groups.map(
      ({ id }) => reused.get(id) ?? built.find((item) => item.id === id),
    );
    if (changed.length) {
      if (!isDeepStrictEqual(keys, await snapshot()))
        throw new Error('打包期间插件输入发生变化，未更新缓存');
      const entries = [];
      for (const report of reports) {
        const { id } = report;
        const directory = join(output, id);
        const hash = await outputDigest(directory);
        if (reused.has(id)) {
          if (hash !== index.get(id).output) throw new Error('打包期间复用产物发生变化 ' + id);
        } else {
          const owner = await readJson(join(directory, '.deviceforge-build.json'));
          if (owner.format_version !== 1 || owner.owner !== 'official-plugin:' + id)
            throw new Error('插件构建目录归属不符 ' + id);
          if (!hash) throw new Error('本地交付文件大小异常 ' + id);
          const zip = await measureFile(join(directory, 'plugin.zip'), OFFLINE_LIMIT);
          if (zip.sha256 !== report.sha256 || zip.size !== report.size)
            throw new Error('插件 ZIP 摘要不符 ' + id);
          if (!isDeepStrictEqual(report, await readJson(join(directory, 'pack-report.json'))))
            throw new Error('插件构建回执不一致 ' + id);
        }
        entries.push({ id, key: keys.get(id), output: hash });
      }
      const cache = await buildDirectory(root, join(root, 'artifacts/build-cache'));
      const temp = join(cache, indexName + '.' + randomUUID());
      await writeFile(temp, jsonBytes({ format_version: 1, entries }), { flag: 'wx' });
      await rename(temp, join(cache, indexName));
    }
    return {
      kind: 'local_plugin_archives',
      reports,
      reused: [...reused.keys()],
      built: built.map((item) => item.id),
    };
  }
  return { changed, finish };
}
