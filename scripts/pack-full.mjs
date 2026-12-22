#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inside, regularFile } from '../cli/src/paths.mjs';
import { npmCommand } from '../cli/src/processes.mjs';
import { prepareRuntime } from './prepare-runtime.mjs';
import { assembleBundledPlugins, copyPackageSources } from './full-package.mjs';
import { resolveToolInventory } from './plugin-releases/build-official-releases.mjs';
import { measureFile } from './plugin-releases/io.mjs';
import { OFFLINE_LIMIT } from './plugin-releases/contract.mjs';
import { jsonBytes } from './plugin-releases/pack.mjs';
import { withPackageProgress } from './package-progress.mjs';
import { buildDirectory } from './build-directory.mjs';
import { withReleaseDirectory } from './release-build-safety.mjs';
import { bundledPluginExclusions } from './bundled-plugin-policy.mjs';
import { verifyOfficialReleaseReport } from './release-report-verification.mjs';
import { writeDistributionMetadata } from './distribution-metadata.mjs';

const execute = promisify(execFile);
const defaultRoot = fileURLToPath(new URL('../', import.meta.url));

export function parseArguments(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 2) {
    const key = {
      '--tool-inventory': 'inventory',
      '--output-dir': 'outputDirectory',
      '--exclude-plugin': 'exclude',
    }[args[index]];
    if (
      !key ||
      (key !== 'exclude' && options[key] !== undefined) ||
      !args[index + 1] ||
      args[index + 1].startsWith('--')
    )
      throw new Error(
        '完整发行参数无效：支持 --tool-inventory <文件>、--output-dir <目录>、--exclude-plugin <插件ID>',
      );
    if (key === 'exclude') {
      if (
        !/^[a-z0-9][a-z0-9._-]{0,98}$/.test(args[index + 1]) ||
        options.exclude?.includes(args[index + 1])
      )
        throw new Error('完整发行参数中的排除插件ID无效或重复');
      (options.exclude ??= []).push(args[index + 1]);
    } else options[key] = args[index + 1];
  }
  return options;
}

export async function packFull(
  {
    root = defaultRoot,
    inventory,
    exclude = [],
    outputDirectory,
    platform = process.platform,
    arch = process.arch,
  } = {},
  dependencies = {},
) {
  if (`${platform}-${arch}` !== 'win32-x64')
    throw new Error('完整发行仅支持 win32-x64，当前官方发布引擎不支持其他平台');
  root = resolve(root);
  exclude = bundledPluginExclusions(exclude);
  if (inventory !== undefined) inventory = resolve(inventory);
  await resolveToolInventory(inventory);
  const destination =
    outputDirectory === undefined ? join(root, 'artifacts/full-package') : resolve(outputDirectory);
  for (const name of ['build-cache', 'npm-cache', 'resource-server', 'plugins', 'selected-plugins']) {
    const protectedDirectory = join(root, 'artifacts', name);
    if (inside(destination, protectedDirectory) || inside(protectedDirectory, destination))
      throw new Error('完整包目录不能占用其他 artifacts 目标或共享缓存');
  }
  const result = await withReleaseDirectory(root, destination, async (directory) => {
    const packageRoot = join(directory, 'package');
    const temporary = join(directory, 'temporary'),
      cache = await buildDirectory(
        root,
        process.env.DEVICEFORGE_PACKAGE_NPM_CACHE ?? join(root, 'artifacts/npm-cache'),
      );
    await mkdir(temporary);
    await mkdir(cache, { recursive: true });
    const overrides = {
      TEMP: temporary,
      TMP: temporary,
      TMPDIR: temporary,
      npm_config_cache: cache,
      npm_config_ignore_scripts: 'false',
    };
    const previous = Object.fromEntries(
      Object.keys(overrides).map((key) => [key, process.env[key]]),
    );
    Object.assign(process.env, overrides);
    try {
      const assertBaseline = async (report) => {
        if (!report.source_baseline)
          throw new Error('官方发行缺少 source_baseline，不能复用未冻结组件');
        const { assertReleaseSourceBaseline } = await import(
          './plugin-releases/source-baseline.mjs'
        );
        await assertReleaseSourceBaseline(root, report.source_baseline);
      };
      if (dependencies.releaseReport !== undefined) {
        await assertBaseline(dependencies.releaseReport);
        await verifyOfficialReleaseReport(root, dependencies.releaseReport);
      }
      console.error(`完整发行输出目录：${directory}`);
      const pkg = await withPackageProgress('1/5 准备发行副本', () =>
        copyPackageSources(root, packageRoot),
      );
      await withPackageProgress('2/5 构建宿主与前端', () =>
        (dependencies.prepareRuntime ?? prepareRuntime)({
          root,
          target: 'x86_64-pc-windows-msvc',
          destination: join(packageRoot, 'runtime'),
          stagingRoot: join(directory, 'runtime-staging'),
          isolatedFrontend: true,
        }),
      );
      // 复用或恢复运行包的准备器也必须按本轮发行副本刷新资料。
      await writeDistributionMetadata({ root: packageRoot });
      const releases = await withPackageProgress('3/5 编译并打包官方插件', async () => {
        if (dependencies.releaseReport !== undefined) return dependencies.releaseReport;
        const builder =
          dependencies.buildOfficialPluginReleases ??
          dependencies.buildOfficialReleases ??
          (await import('./plugin-releases/build-official-plugin-releases.mjs'))
            .buildOfficialPluginReleases;
        return builder({
          root,
          ...(dependencies.buildOfficialReleases && !dependencies.buildOfficialPluginReleases
            ? { destination: join(directory, 'official-releases') }
            : {}),
          inventory,
          runtimeDirectory: join(packageRoot, 'runtime'),
          redistributionRequired: true,
          exclude,
        });
      });
      if (releases?.complete !== true || releases.platform !== 'win32-x64')
        throw new Error('官方插件发布尚未全部完成或平台不符');
      const strictReport =
        dependencies.releaseReport !== undefined || !dependencies.buildOfficialReleases;
      const assertCurrentBaseline = async () => {
        if (!strictReport) return;
        await assertBaseline(releases);
      };
      await assertCurrentBaseline();
      if (strictReport) await verifyOfficialReleaseReport(root, releases);
      const bundled = await withPackageProgress('4/5 校验并组装随附插件', () =>
        assembleBundledPlugins({
          runtime: join(packageRoot, 'runtime'),
          releases: releases.reports,
          exclude,
        }),
      );
      const output = join(directory, 'npm');
      await mkdir(output);
      const npm = npmCommand();
      await assertCurrentBaseline();
      const packed = await withPackageProgress('5/5 生成最终 TGZ', () =>
        (dependencies.execute ?? execute)(
          npm.command,
          [...npm.prefix, 'pack', '--ignore-scripts=false', '--json', '--pack-destination', output],
          {
            cwd: packageRoot,
            env: { ...process.env },
            windowsHide: true,
            timeout: 120000,
            maxBuffer: 16 * 1024 * 1024,
          },
        ),
      );
      if (packed.stderr) process.stderr.write(packed.stderr);
      const results = JSON.parse(packed.stdout);
      if (
        !Array.isArray(results) ||
        results.length !== 1 ||
        results[0].name !== pkg.name ||
        results[0].version !== pkg.version
      )
        throw new Error('完整 npm 包身份或版本与官方源码不一致');
      const archive = await regularFile(output, results[0].filename);
      const measured = await measureFile(archive, OFFLINE_LIMIT);
      if (measured.size !== results[0].size)
        throw new Error('完整 npm 包实际大小与 npm 报告不一致');
      await assertCurrentBaseline();
      const report = {
        directory: destination,
        packageRoot: join(destination, 'package'),
        archive: join(destination, relative(directory, archive)),
        name: pkg.name,
        version: pkg.version,
        platform: 'win32-x64',
        ...measured,
        plugins: bundled.plugins,
        excluded_plugins: exclude,
        tool_inventory_supplied: inventory !== undefined,
        offline_ready: false,
        ...(releases.source_revision ? { source_revision: releases.source_revision } : {}),
      };
      await writeFile(join(directory, 'full-package-report.json'), jsonBytes(report), {
        flag: 'wx',
      });
      return report;
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
  console.error(`完整发行已完成，包含${result.plugins.length}个随附插件：${result.archive}`);
  return result;
}

export async function main(args = process.argv.slice(2)) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(
      '用法：node scripts/pack-full.mjs [--tool-inventory <已确认可再分发的库存.json>] [--exclude-plugin <插件ID>] [--output-dir <artifacts内固定目录>]\n默认覆盖 artifacts/full-package；默认不随附 ai-assistant、ai-sdk 及 AI 助手前端；完整发行仅支持 win32-x64；排除参数可重复并追加到默认排除项；设备插件默认携带 HDC、HOScrcpy 和 sib。JDK 优先复用本机版本，缺失时从官方来源下载。',
    );
    return;
  }
  console.log(JSON.stringify(await packFull(parseArguments(args)), null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
