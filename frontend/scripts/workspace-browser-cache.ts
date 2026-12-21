import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { auditBrowserBundle } from './browser-bundle-closure.ts';
import { hash, object, readObject } from './workspace-release-inputs.ts';
import { workspacePluginEntry } from './workspace-plugin-entry.ts';
import type { PreparedReleasePackages } from './workspace-release-packages.ts';

const digest = (data: unknown) => hash(Buffer.from(JSON.stringify(data)));

// 同一批插件共享公开包和 Tailwind 扫描范围。只把当前插件自己的源码放入单项指纹。
export async function browserBuildInputs(frontend: string, prepared: PreparedReleasePackages, theme: string, tool: Buffer) {
  const files = ['package.json', 'package-lock.json', 'scripts/build-workspace-plugins.ts', 'scripts/workspace-release-inputs.ts',
    'scripts/workspace-browser-cache.ts', 'scripts/workspace-release-packages.ts', 'scripts/workspace-installed-imports.ts'];
  const imports = await Promise.all(Object.keys(prepared.imports).sort().map(async name => {
    const file = prepared.imports[name]!;
    return [name, relative(frontend, file), hash(await readFile(file))];
  }));
  return digest({ node: process.version, platform: process.platform, arch: process.arch,
    mode: process.env.NODE_ENV, vite: Object.entries(process.env).filter(([name]) => name.startsWith('VITE_')).sort(),
    tooling: await Promise.all(files.map(async file => hash(await readFile(join(frontend, file))))),
    tool: hash(tool), theme, wrapper: workspacePluginEntry(), imports,
    packages: prepared.packages.map(({ name, version, sha256 }) => [name, version, sha256]),
  });
}

export function browserBuildKey(inputs: string, source: { id: string; files: readonly { name: string; sha256: string }[] }, entry: string) {
  return digest({ inputs, source, entry });
}

export async function readBrowserCache(delivery: string) {
  const cache = new Map<string, { key: string; digest: string }>();
  let report;
  try { report = await readObject(join(delivery, 'build-report.json')); }
  catch (error) {
    if (error instanceof SyntaxError || object(error) && error.code === 'ENOENT') return cache;
    throw error;
  }
  if (report.kind !== 'official_browser_plugin_releases' || report.formatVersion !== 1 || !Array.isArray(report.releases)) return cache;
  for (const release of report.releases) {
    if (!object(release) || typeof release.id !== 'string' || !object(release.browserCache)) continue;
    const { key, digest } = release.browserCache;
    if (typeof key === 'string' && typeof digest === 'string') cache.set(release.id, { key, digest });
  }
  return cache;
}

// 调用方已在批次锁内核对交付目录归属和普通文件树。只从实际审计结果取路径，拒绝报告提供的路径。
export async function restoreBrowserBuild(previous: string, current: string, expected: string) {
  const dist = join(previous, 'dist');
  let prior;
  try { prior = await auditBrowserBundle(dist); }
  catch { return false; }
  if (prior.computedImports.length || digest(prior.files) !== expected ||
      !prior.files.some(file => file.name === 'index.js') ||
      !prior.files.some(file => file.name === 'plugin-entry.js' && file.sha256 === hash(Buffer.from(workspacePluginEntry())))) return false;
  for (const file of prior.files) {
    const target = join(current, 'dist', file.name);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(dist, file.name), target, 1);
    if (hash(await readFile(target)) !== file.sha256) throw new Error('复制期间浏览器缓存发生变化，拒绝交付');
  }
  return true;
}
