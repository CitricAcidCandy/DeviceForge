import { spawn } from 'node:child_process';
import { readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withBuildDirectory } from '../build-directory.mjs';
import { withPackageProgress } from '../package-progress.mjs';
import { buildOfficialReleases } from './build-official-releases.mjs';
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

export async function buildOfficialPluginReleases({
  root = defaultRoot, inventory, runtimeDirectory, exclude = [], redistributionRequired = true,
} = {}, dependencies = {}) {
  root = resolve(root);
  const output = join(root, 'artifacts/plugins');
  return withBuildDirectory(root, output, async () => {
    await writeFile(join(output, 'build-report.json'), jsonBytes({ complete: false, platform: 'win32-x64', reports: [] }));
    const sourceBaseline = await releaseSourceBaseline(root);
    const browsers = await browserSources(root);
    const servers = (await officialSources(root)).reports;
    const plan = officialPluginPlan({ browsers, servers, exclude });
    const serverIds = plan.flatMap((group) => group.servers);
    const browserIds = plan.map((group) => group.browser).filter(Boolean);
    const native = await withPackageProgress('构建服务器组件', () =>
      (dependencies.buildServerReleases ?? buildOfficialReleases)({
        root, inventory, runtimeDirectory, redistributionRequired,
        exclude: servers.filter((source) => !serverIds.includes(source.id)).map((source) => source.id),
        destination: join(root, 'artifacts/build-cache/server-plugins'),
      }));
    if (!native.complete) throw new Error('服务器组件构建尚未完成');
    const browserOutput = join(root, 'artifacts/build-cache/browser-plugins');
    await withPackageProgress('构建浏览器组件', async () => {
      const result = await (dependencies.execute ?? execute)(process.execPath, [
        join(root, 'frontend/scripts/build-workspace-plugins.ts'), browserOutput,
        '--selected', browserIds.join(','),
      ], { cwd: join(root, 'frontend'), windowsHide: true, timeout: 1800000 });
      if (result.stdout) process.stdout.write(result.stdout);
      if (result.stderr) process.stderr.write(result.stderr);
    });
    const browser = await readJson(join(browserOutput, 'build-report.json'));
    if (browser.releases.length !== browserIds.length ||
        browser.releases.some((release) => !browserIds.includes(release.id)))
      throw new Error('浏览器组件结果与选择的发布计划不符');
    await assertReleaseSourceBaseline(root, sourceBaseline);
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
    await assertReleaseSourceBaseline(root, sourceBaseline);
    const report = {
      format_version: 1, complete: true, platform: 'win32-x64', reports,
      excluded_plugins: exclude, components: reports.flatMap((item) => item.components),
      source_baseline: sourceBaseline,
      source_revision: digestBytes(jsonBytes({ native: native.native_components, browser: browser.sources })),
      real_host_installed: false, market_published: false, device_verified: false,
    };
    await writeFile(join(output, 'build-report.json'), jsonBytes(report));
    return report;
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length > 2) throw new Error('统一官方插件构建暂不接收位置参数；工具库存由 pack:all 传入');
  console.log(JSON.stringify(await buildOfficialPluginReleases(), null, 2));
}
