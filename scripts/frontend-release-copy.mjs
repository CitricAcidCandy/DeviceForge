import { createHash } from 'node:crypto';
import { copyFile, lstat, readFile, readdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { inside } from '../cli/src/paths.mjs';
import { npmCommand } from '../cli/src/processes.mjs';
import { buildDirectory } from './build-directory.mjs';
import { localProjectDirectories } from './local-project-directories.mjs';
import { ordinaryDirectory } from './release-build-safety.mjs';

const fallbackDirectories = new Set(['default-shell', 'marketplace']);
const ignoredDirectories = new Set([
  'node_modules',
  '.git',
  ...localProjectDirectories,
  'docs',
  'tests',
  'artifacts',
]);

async function localPackages(root) {
  const packages = new Set();
  const visit = async (directory, optional = false) => {
    if (packages.has(directory)) return;
    if (!inside(root, directory)) throw new Error('发行本地依赖不能越出工程');
    packages.add(directory);
    const values = [];
    const localInput = async (path) => {
      const info = await lstat(path);
      if (!info.isFile() || info.isSymbolicLink())
        throw new Error('发行本地依赖清单必须为普通文件');
      return JSON.parse(await readFile(path, 'utf8'));
    };
    let descriptor;
    try {
      descriptor = await localInput(join(directory, 'package.json'));
    } catch (error) {
      if (error.code === 'ENOENT' && optional) {
        packages.delete(directory);
        return;
      }
      throw error;
    }
    for (const key of [
      'dependencies',
      'devDependencies',
      'optionalDependencies',
      'peerDependencies',
    ])
      values.push(...Object.values(descriptor[key] ?? {}));
    try {
      const lock = await localInput(join(directory, 'package-lock.json'));
      for (const item of Object.values(lock.packages ?? {}))
        if (typeof item.resolved === 'string')
          values.push(
            item.link && !item.resolved.startsWith('file:')
              ? `file:${item.resolved}`
              : item.resolved,
          );
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    for (const value of values)
      if (typeof value === 'string' && value.startsWith('file:')) {
        const path = resolve(directory, value.slice(5));
        const info = await lstat(path);
        if (info.isSymbolicLink()) throw new Error('发行本地依赖不能包含链接');
        if (info.isDirectory()) await visit(path);
        else if (info.isFile()) packages.add(path);
        else throw new Error('发行本地依赖必须为普通文件或目录');
      }
  };
  for (const directory of [
    root,
    join(root, 'frontend'),
    ...[...fallbackDirectories].map((name) => join(root, 'frontend/plugins', name)),
  ])
    await visit(directory, fallbackDirectories.has(directory.split(sep).at(-1)));
  return packages;
}

async function syncDirectory(root, source, destination, filter) {
  const sourceInfo = await lstat(source);
  if (!sourceInfo.isDirectory() || sourceInfo.isSymbolicLink())
    throw new Error('前端发行源码必须为普通目录');
  await ordinaryDirectory(root, destination);
  const retained = new Set();
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const path = join(source, entry.name);
    if (!filter(path)) continue;
    if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile()))
      throw new Error('前端发行源码不能包含链接或非普通成员');
    const target = join(destination, entry.name);
    retained.add(entry.name);
    if (entry.isDirectory()) await syncDirectory(root, path, target, filter);
    else {
      try {
        const info = await lstat(target);
        if (!info.isFile() || info.isSymbolicLink())
          throw new Error('发行源码副本目标不是普通文件');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      await copyFile(path, target);
    }
  }
  for (const entry of await readdir(destination, { withFileTypes: true })) {
    if (retained.has(entry.name) || ['node_modules', 'dist'].includes(entry.name)) continue;
    const path = join(destination, entry.name);
    const remove = async (current) => {
      const info = await lstat(current);
      if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory()))
        throw new Error('前端发行副本清理拒绝链接或非普通成员');
      if (info.isDirectory())
        for (const name of await readdir(current)) await remove(join(current, name));
      if (info.isDirectory()) await rmdir(current);
      else await rm(current);
    };
    await remove(path);
  }
}

export async function copyFrontendForRelease(root, destination) {
  root = resolve(root);
  destination = resolve(destination);
  if (destination === join(root, 'frontend') || inside(join(root, 'frontend'), destination))
    throw new Error('前端发行副本不能放在开发前端内');
  const dependencies = await localPackages(root);
  const retainedPlugins = new Set([...fallbackDirectories]);
  for (const directory of dependencies) {
    const path = relative(join(root, 'frontend/plugins'), directory).split(sep);
    if (path.length && !path[0].startsWith('..') && path[0] !== '') retainedPlugins.add(path[0]);
  }
  const pluginPackages = new Map();
  for (const entry of await readdir(join(root, 'frontend/plugins'), { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    try {
      const metadata = JSON.parse(await readFile(join(root, 'frontend/plugins', entry.name, 'package.json'), 'utf8'));
      if (typeof metadata.name === 'string') pluginPackages.set(metadata.name, entry.name);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const collectHostImports = async (directory) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error('宿主发行源码扫描拒绝链接');
      if (entry.isDirectory()) await collectHostImports(path);
      else if (entry.isFile() && /\.tsx?$/u.test(entry.name)) {
        const text = await readFile(path, 'utf8');
        for (const match of text.matchAll(/['"](@deviceforge\/[a-z0-9-]+)(?:\/[^'"]*)?['"]/gu)) {
          const name = pluginPackages.get(match[1]);
          if (name) retainedPlugins.add(name);
        }
      }
    }
  };
  await collectHostImports(join(root, 'frontend/src'));
  await buildDirectory(root, destination);
  for (const file of ['package.json', 'package-lock.json'])
    await syncFile(root, join(root, file), join(destination, file));
  const directories = [
    'frontend',
    'examples/browser-debugger',
    'cli/src/plugin-authoring/core',
    // Vite 配置与正式宿主共用直播中继，旧版工程没有该模块。
    ...((await lstat(join(root, 'cli/src/frame-share.mjs'), { throwIfNoEntry: false }).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    })) ? ['cli/src/frame-share.mjs', 'cli/src/frame-share.d.mts'] : []),
    ...[...dependencies]
      .filter(
        (directory) =>
          directory !== root &&
          directory !== join(root, 'frontend') &&
          !inside(join(root, 'frontend'), directory),
      )
      .map((directory) => relative(root, directory)),
  ];
  for (const directory of [...new Set(directories)]) {
    const source = join(root, directory);
    if ((await lstat(source)).isFile()) {
      await syncFile(root, source, join(destination, directory));
      continue;
    }
    await syncDirectory(root, source, join(destination, directory), (path) => {
      const parts = relative(source, path).split(sep);
      if (
        parts.some((part) => ignoredDirectories.has(part.toLowerCase())) ||
        (directory === 'frontend' &&
          (parts[0] === 'dist' ||
            (parts[0] === 'plugins' && parts.length > 1 && !retainedPlugins.has(parts[1]))))
      )
        return false;
      return true;
    });
  }
  const config = join(destination, 'frontend/vite.config.ts');
  try {
    const text = await readFile(config, 'utf8');
    const inputs = /input:\s*\{[\s\S]*?\n\s*\},/;
    const declaration = text.match(inputs)?.[0];
    if (
      !declaration ||
      !declaration.includes("'./index.html'") ||
      !declaration.includes("'./src/app/public-runtime.ts'")
    )
      throw new Error('前端发行配置无法确认宿主与公开入口，拒绝携带业务验收入口');
    await writeFile(
      config,
      text.replace(
        inputs,
        `input: {
        app: fileURLToPath(new URL('./index.html', import.meta.url)),
        'plugin-host': fileURLToPath(new URL('./src/app/public-runtime.ts', import.meta.url)),
      },`,
      ),
    );
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const sources = join(destination, 'frontend/src/app/composition/official-sources.ts');
  try {
    const text = await readFile(sources, 'utf8');
    if (
      !text.includes('../../../plugins/*/manifest.json') ||
      !text.includes('../../../plugins/*/src/index.ts') ||
      !text.includes('export const officialSources = manifestPluginSources(manifests, entries);')
    )
      throw new Error('前端发行来源清单结构改变，无法确认启动回退范围');
    await writeFile(
      sources,
      text
        .replaceAll('../../../plugins/*/', '../../../plugins/{default-shell,marketplace}/')
        .replace(
          'export const officialSources = manifestPluginSources(manifests, entries);',
          'const fallbackDirectory = manifestPluginSources(manifests, entries);\nexport const officialSources = { ...fallbackDirectory, sources: fallbackDirectory.sources.map((source) => ({ ...source, bootstrapFallback: true })) };',
        ),
    );
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return join(destination, 'frontend');
}

async function syncFile(root, source, target) {
  await ordinaryDirectory(root, dirname(target));
  for (const path of [source, target]) {
    try {
      const info = await lstat(path);
      if (!info.isFile() || info.isSymbolicLink()) throw new Error('发行输入及副本必须为普通文件');
    } catch (error) {
      if (error.code !== 'ENOENT' || path === source) throw error;
    }
  }
  await copyFile(source, target);
}

export async function installFrontendDependencies(root, source, execute, options) {
  const npm = npmCommand(options.env);
  const locals = await localPackages(source);
  for (const [directory, args] of [
    [source, ['ci', '--ignore-scripts']],
    [join(source, 'frontend'), ['ci']],
  ]) {
    const marker = join(
      source,
      directory === source ? '.root-dependencies.json' : '.frontend-dependencies.json',
    );
    const hash = createHash('sha256').update(
      JSON.stringify({
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        args,
      }),
    );
    const inputs = [join(directory, 'package.json'), join(directory, 'package-lock.json')];
    for (const local of locals) {
      if (local === directory) continue;
      const info = await lstat(local);
      inputs.push(info.isFile() ? local : join(local, 'package.json'));
    }
    for (const path of inputs) {
      hash.update(relative(source, path));
      try {
        hash.update(await readFile(path));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        hash.update('missing');
      }
    }
    const fingerprint = hash.digest('hex');
    try {
      const info = await lstat(marker);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 1024)
        throw new Error('发行依赖指纹必须为有界普通文件');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    let reusable = false;
    try {
      const info = await lstat(join(directory, 'node_modules'));
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('发行依赖必须为普通目录');
      reusable = JSON.parse(await readFile(marker, 'utf8')).fingerprint === fingerprint;
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
    if (reusable) continue;
    await rm(marker, { force: true });
    await execute(npm.command, [...npm.prefix, ...args], { ...options, cwd: directory });
    await ordinaryDirectory(root, join(directory, 'node_modules'));
    await writeFile(marker, JSON.stringify({ fingerprint }));
  }
}
