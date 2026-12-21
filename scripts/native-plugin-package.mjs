import { execFile } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { promisify } from 'node:util';
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { buildDirectory, withBuildDirectory } from './build-directory.mjs';
import { ordinaryDirectory, publishBuildFiles, removeBuildTree } from './release-build-safety.mjs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inside, readJson, regularFile } from '../cli/src/paths.mjs';
import { materializeManifest } from '../cli/src/plugin-package.mjs';
import { npmCommand } from '../cli/src/processes.mjs';
import {
  nativePluginPlan,
  nativePluginReadme,
  selectPluginPlans,
  verifyNativeHost,
} from './native-plugin-plan.mjs';
import {
  copyNativePluginConfiguration,
  copyNativePluginDependencies,
  loadNativePluginSource,
} from './native-plugin-source.mjs';
import { copyNativePluginAssets } from './native-plugin-assets.mjs';
import { measureFile } from './plugin-releases/io.mjs';

const execute = promisify(execFile);
const defaultRoot = fileURLToPath(new URL('../', import.meta.url));

async function loadPlans(backend, selected, options) {
  const output = await options.execute(
    'cargo',
    ['metadata', '--format-version', '1', '--no-deps'],
    options,
  );
  const metadata = JSON.parse(output.stdout);
  const packages = metadata.packages.filter(
    (pkg) =>
      metadata.workspace_members.includes(pkg.id) &&
      inside(join(backend, 'plugins'), dirname(pkg.manifest_path)),
  );
  const plans = await Promise.all(
    packages.map(async (pkg) => {
      const sourceDirectory = dirname(pkg.manifest_path);
      const { manifest, configurationTemplates, assets, marketMetadata, dependencies } =
        await loadNativePluginSource(sourceDirectory);
      return {
        ...nativePluginPlan(pkg, manifest),
        sourceDirectory,
        configurationTemplates,
        assets,
        marketMetadata,
        dependencies,
      };
    }),
  );
  return { metadata, plans: selectPluginPlans(plans, selected) };
}

async function compilePlugins(plans, metadata, options, runtimeDirectory) {
  // 完整打包复用同一轮宿主产物。单独打包插件时仍由 Cargo 提供校验器。
  const validator = runtimeDirectory === undefined
    ? undefined
    : await regularFile(runtimeDirectory, 'win32-x64/validate-plugin.exe');
  const compiler = await options.execute('rustc', ['-vV'], options);
  const host = verifyNativeHost(compiler.stdout.match(/^host: (.+)$/m)?.[1]?.trim() || '');
  const args = [
    'build',
    '--locked',
    '--release',
    '--target',
    host,
    '--target-dir',
    options.env.CARGO_TARGET_DIR,
    '--message-format=json-render-diagnostics',
  ];
  // 只链接校验器和所选插件入口，避免连带链接宿主主程序。
  if (!validator) args.push('-p', 'apk-server', '--bin', 'validate-plugin');
  for (const plan of plans) args.push('-p', plan.crate, '--bin', plan.target);
  const building = options.execute('cargo', args, { ...options, timeout: 3600000 });
  building.child?.stderr?.pipe(process.stderr, { end: false });
  const build = await building;
  const artifacts = build.stdout
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter(
      (entry) =>
        entry.reason === 'compiler-artifact' &&
        entry.executable &&
        entry.target.kind.includes('bin'),
    );
  async function binary(packageId, target) {
    const entry = artifacts.find(
      (item) => item.package_id === packageId && item.target.name === target,
    );
    if (!entry || !inside(metadata.target_directory, entry.executable))
      throw new Error('Cargo 没有返回目标目录内的原生入口');
    return regularFile(dirname(entry.executable), basename(entry.executable));
  }
  if (validator) return { validator, binary };
  const server = metadata.packages.find(
    (pkg) => pkg.name === 'apk-server' && metadata.workspace_members.includes(pkg.id),
  );
  if (!server) throw new Error('工作区缺少插件校验器');
  return { validator: await binary(server.id, 'validate-plugin'), binary };
}

async function packOne(plan, temporary, destination, compiled, options, cliVersion) {
  const directory = join(temporary, plan.id);
  await mkdir(join(directory, 'bin'), { recursive: true });
  await copyFile(await compiled.binary(plan.packageId, plan.target), join(directory, plan.entry));
  await copyNativePluginConfiguration(plan, directory);
  await copyNativePluginDependencies(plan, directory);
  await copyNativePluginAssets(plan.assets, directory, [
    plan.entry,
    'dependencies.json',
    ...plan.configurationTemplates.map((template) => `bin/${template.name}`),
  ]);
  const sourceReadme = await readFile(await regularFile(plan.sourceDirectory, 'README.md'), 'utf8');
  await writeFile(
    join(directory, 'README.md'),
    nativePluginReadme(plan, cliVersion, sourceReadme, plan.configurationTemplates) +
      (plan.portableManifest.configuration
        ? '\n\n宿主可根据 plugin.json 的 configuration.schema 在插件管理中编辑配置。保存后的修订通过 DEVICEFORGE_PLUGIN_CONFIG 交给插件；旧 --config 与旁置配置仍可用于独立部署。公开模板不会覆盖已有配置。路径示例须改为部署机器实际路径，切换存储目录不自动迁移数据。\n'
        : ''),
  );
  const packageJson =
    plan.dependencies === undefined
      ? plan.packageJson
      : {
          ...plan.packageJson,
          files: [...new Set([...plan.packageJson.files, 'dependencies.json'])],
        };
  await writeFile(join(directory, 'package.json'), JSON.stringify(packageJson, null, 2));
  await writeFile(join(directory, 'plugin.json'), JSON.stringify(plan.portableManifest, null, 2));
  // 展示资料属于插件自身；实际配置与凭据不进入发行包。
  if (plan.marketMetadata)
    await writeFile(join(directory, 'market.json'), JSON.stringify(plan.marketMetadata, null, 2));
  // 与真正安装器共用入口映射和 Rust 注册门禁，打包阶段也不执行插件。
  const manifest = await materializeManifest(directory, directory);
  const checkPath = join(temporary, `${plan.id}.validate.json`);
  await writeFile(checkPath, JSON.stringify(manifest));
  await options.execute(compiled.validator, [checkPath], {
    ...options,
    timeout: 15000,
    maxBuffer: 65536,
  });
  const npm = npmCommand(options.env);
  const output = await options.execute(
    npm.command,
    [...npm.prefix, 'pack', '--ignore-scripts', '--json', '--pack-destination', destination],
    { ...options, cwd: directory },
  );
  const packed = JSON.parse(output.stdout);
  if (
    !Array.isArray(packed) ||
    packed.length !== 1 ||
    packed[0].name !== plan.packageJson.name ||
    packed[0].version !== plan.packageJson.version
  )
    throw new Error('npm 打包结果与插件计划不一致');
  const archive = await regularFile(destination, packed[0].filename);
  if ((await measureFile(archive)).size !== packed[0].size)
    throw new Error('原生插件归档实际大小与npm报告不符');
  return {
    id: plan.id,
    name: packed[0].name,
    version: packed[0].version,
    archive,
    size: packed[0].size,
  };
}

export async function packNativePlugins(
  {
    root = defaultRoot,
    destination = join(root, 'artifacts'),
    selected = [],
    runtimeDirectory,
    signal,
    stagingRoot = join(root, 'artifacts/native-plugin-staging'),
  } = {},
  dependencies = {},
) {
  root = resolve(root);
  destination = resolve(destination);
  stagingRoot = resolve(stagingRoot);
  const outputLock =
    destination === join(root, 'artifacts')
      ? join(root, 'artifacts/build-cache/native-output')
      : destination;
  return withBuildDirectory(root, stagingRoot, () =>
    withBuildDirectory(root, outputLock, async () => {
      if (destination !== join(root, 'artifacts')) await buildDirectory(root, destination);
      else await ordinaryDirectory(root, destination);
      if (
        inside(stagingRoot, destination) ||
        (inside(destination, stagingRoot) && destination !== join(root, 'artifacts'))
      )
        throw new Error('原生插件目标与暂存不能重叠');
      const backend = join(root, 'backend');
      const cliVersion = (await readJson(join(root, 'package.json'))).version;
      const environment = { ...process.env };
      const cargoTarget = await buildDirectory(root, join(root, 'artifacts/build-cache/backend'));
      environment.CARGO_TARGET_DIR = cargoTarget;
      environment.CARGO_INCREMENTAL = '0';
      environment.CARGO_BUILD_JOBS ||= String(Math.min(4, availableParallelism()));
      environment.npm_config_cache = await buildDirectory(root, join(root, 'artifacts/npm-cache'));
      delete environment.APK_API_TOKEN;
      const options = {
        cwd: backend,
        env: environment,
        windowsHide: true,
        timeout: 120000,
        maxBuffer: 16 * 1024 * 1024,
        signal,
        execute: dependencies.execute ?? execute,
      };
      return withBuildDirectory(root, cargoTarget, async () => {
        const { metadata, plans } = await loadPlans(backend, selected, options);
        if (resolve(metadata.target_directory) !== cargoTarget)
          throw new Error('Cargo 目标目录与发行缓存不一致');
        const compiled = await compilePlugins(plans, metadata, options, runtimeDirectory);
        const temporary = join(stagingRoot, 'plugin-pack');
        const archives = join(stagingRoot, 'archives');
        const previous = await buildDirectory(root, join(stagingRoot, 'previous-files'));
        if ((await readdir(previous)).length) throw new Error('原生插件备份尚未恢复');
        for (const directory of [temporary, archives]) {
          await removeBuildTree(root, directory);
          await mkdir(directory);
        }
        try {
          const results = [];
          for (const plan of plans)
            results.push(await packOne(plan, temporary, archives, compiled, options, cliVersion));
          await publishBuildFiles(
            root,
            stagingRoot,
            destination,
            results.map((item) => basename(item.archive)),
          );
          return results.map((item) => ({
            ...item,
            archive: join(destination, basename(item.archive)),
          }));
        } finally {
          // 仅清理本次创建的暂存目录，发布的 tgz 和其他构建目录继续保留。
          if (!inside(stagingRoot, temporary) || temporary === stagingRoot)
            throw new Error('插件打包清理路径越界');
          await removeBuildTree(root, temporary);
          await removeBuildTree(root, archives);
        }
      });
    }),
  );
}
