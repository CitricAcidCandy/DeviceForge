import { spawn } from 'node:child_process';
import { readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withBuildDirectory } from '../build-directory.mjs';
import { withPackageProgress } from '../package-progress.mjs';
import { buildOfficialReleases } from './build-official-releases.mjs';
import { localPluginPlan } from './local-plugin-cache.mjs';
import { officialSources } from './official.mjs';
import { readJson } from './io.mjs';
import { digestBytes, jsonBytes } from './pack.mjs';
import { officialPluginPlan } from './official-plugin-groups.mjs';
import { composeOfficialPlugin } from './compose-official-plugin.mjs';
import { releaseSourceBaseline, assertReleaseSourceBaseline } from './source-baseline.mjs';

async function execute(command, args, options) {
  return new Promise((accept, reject) => {
    const child = spawn(command, args, { ...options, stdio: 'inherit' });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) accept({});
      else reject(new Error(`浏览器组件构建未完成：退出码 ${code ?? signal}`));
    });
  });
}
const defaultRoot = fileURLToPath(new URL('../../', import.meta.url));

async function browserSources(root) {
  const browsers = [];
  for (const entry of await readdir(join(root, 'frontend/plugins'), { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const directory = join(root, 'frontend/plugins', entry.name);
    try {
      const manifest = await readJson(join(directory, 'manifest.json'));
      browsers.push({ id: manifest.id, directory });
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return browsers;
}

export async function officialPluginCatalog(root = defaultRoot) {
  const browsers = await browserSources(root);
  const servers = (await officialSources(root)).reports;
  return { browsers, servers, groups: officialPluginPlan({ browsers, servers }) };
}

export function selectPluginGroups(groups, selected) {
  if (!Array.isArray(selected) || !selected.length || new Set(selected).size !== selected.length)
    throw new Error('请指定不重复的插件 ID');
  for (const id of selected) {
    if (!groups.some((group) => group.id === id))
      throw new Error('未知插件 ' + id + '，运行 node scripts/pack-local.mjs list 查看可用 ID');
  }
  return groups.filter((group) => selected.includes(group.id));
}

export async function buildOfficialPluginReleases({
  root = defaultRoot, inventory, runtimeDirectory, exclude = [], selected, redistributionRequired = true, local,
} = {}, dependencies = {}) {
  root = resolve(root);
  if (local && (selected !== undefined || exclude.length || runtimeDirectory || !redistributionRequired))
    throw new Error('本地 ZIP 缓存仅适用于全部独立插件');
  if (selected !== undefined && exclude.length) throw new Error('指定插件与排除插件不能同时使用');
  const output = join(root, selected === undefined ? 'artifacts/plugins' : 'artifacts/selected-plugins');
  const cache = join(root, 'artifacts/build-cache', selected === undefined ? '' : 'selected');
  return withBuildDirectory(root, output, async () => {
    const sourceBaseline = local ? undefined : await releaseSourceBaseline(root);
    const catalog = await (dependencies.officialPluginCatalog ?? officialPluginCatalog)(root);
    const { browsers, servers, groups } = catalog;
    const incremental = local && await localPluginPlan(root, catalog, inventory, local);
    if (selected !== undefined) {
      const picked = selectPluginGroups(groups, selected);
      exclude = groups.filter((group) => !picked.includes(group)).map((group) => group.id);
    }
    const plan = incremental?.changed ?? officialPluginPlan({ browsers, servers, exclude });
    await writeFile(join(output, 'build-report.json'), jsonBytes({ complete: false, platform: 'win32-x64', reports: [] }));
    const serverIds = plan.flatMap((group) => group.servers);
    const browserIds = plan.map((group) => group.browser).filter(Boolean);
    const buildNative = async () => {
      if (!serverIds.length) return { complete: true, reports: [], native_components: [] };
      return withPackageProgress('构建服务器组件', () =>
        (dependencies.buildServerReleases ?? buildOfficialReleases)({
          root, inventory, runtimeDirectory, redistributionRequired,
          exclude: servers.filter((source) => !serverIds.includes(source.id)).map((source) => source.id),
          destination: join(cache, 'server-plugins'),
        }));
    };
    const buildBrowser = async () => {
      if (!browserIds.length) return { releases: [], sources: [] };
      const browserOutput = join(cache, 'browser-plugins');
      return withPackageProgress('构建浏览器组件', async () => {
        const result = await (dependencies.execute ?? execute)(process.execPath, [
          join(root, 'frontend/scripts/build-workspace-plugins.ts'), browserOutput,
          '--selected', browserIds.join(','),
        ], { cwd: join(root, 'frontend'), windowsHide: true, timeout: 1800000,
          env: { ...process.env, DEVICEFORGE_REUSE_BROWSER_BUILD: process.env.DEVICEFORGE_REUSE_BROWSER_BUILD ?? '1' } });
        if (result.stdout) process.stdout.write(result.stdout);
        if (result.stderr) process.stderr.write(result.stderr);
        return readJson(join(browserOutput, 'build-report.json'));
      });
    };
    // 两侧使用独立工作目录，即使一侧失败也等另一侧退出后再释放批次锁。
    const [native, browser] = selected === undefined && !local
      ? [await buildNative(), await buildBrowser()]
      : await buildSelectedComponents(buildNative, buildBrowser);
    if (!native.complete) throw new Error('服务器组件构建尚未完成');
    if (browser.releases.length !== browserIds.length ||
        browser.releases.some((release) => !browserIds.includes(release.id)))
      throw new Error('浏览器组件结果与选择的发布计划不符');
    if (!local) await assertReleaseSourceBaseline(root, sourceBaseline);
    const reports = [];
    for (const group of plan) {
      const sources = group.servers.map((id) => {
        const result = native.reports.find((report) => report.id === id);
        const source = servers.find((server) => server.id === id);
        if (!result || !source) throw new Error(`服务器构建结果缺失：${id}`);
        return { directory: dirname(result.archive), market: join(root, 'backend/plugins', source.directory, 'market.json') };
      });
      if (group.browser) {
        const result = browser.releases.find((release) => release.id === group.browser);
        if (!result) throw new Error(`浏览器构建结果缺失：${group.browser}`);
        sources.push({ directory: dirname(result.archive), market: join(dirname(result.archive), 'market.json') });
      }
      reports.push(await withPackageProgress(`组装官方发布 ${group.id}`, () =>
        composeOfficialPlugin({ root, group, sources, destination: join(output, group.id) })));
      await writeFile(join(output, 'release-progress.json'), jsonBytes({ complete: false, reports }));
    }
    // 本地跨批次复用的 ZIP 不提供完整发行所要求的同批 source_baseline / source_revision。
    if (!local) await assertReleaseSourceBaseline(root, sourceBaseline);
    const delivery = incremental ? await incremental.finish(reports) : {
      reports, source_baseline: sourceBaseline,
      source_revision: digestBytes(jsonBytes({ native: native.native_components, browser: browser.sources })),
    };
    const report = {
      format_version: 1, complete: true, platform: 'win32-x64', ...delivery,
      excluded_plugins: exclude, components: delivery.reports.flatMap((item) => item.components),
      real_host_installed: false, market_published: false, device_verified: false,
    };
    await writeFile(join(output, 'build-report.json'), jsonBytes(report));
    return report;
  });
}

export async function buildSelectedComponents(native, browser) {
  const results = await Promise.allSettled([native(), browser()]);
  const errors = results.filter(item => item.status === 'rejected').map(item => item.reason);
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, errors.map(error => error.message).join(' / '));
  return results.map(item => item.value);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length > 2) throw new Error('统一官方插件构建暂不接收位置参数；工具库存由 pack:all 传入');
  console.log(JSON.stringify(await buildOfficialPluginReleases(), null, 2));
}
