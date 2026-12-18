import { execFileSync } from 'node:child_process';
import { copyFile, cp, mkdir, writeFile, lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from '../cli/src/runtime.mjs';
import { npmCommand } from '../cli/src/processes.mjs';
import { readJson, regularFile } from '../cli/src/paths.mjs';
import { copyFrontendForRelease, installFrontendDependencies } from './frontend-release-copy.mjs';
import { buildDirectory, withBuildDirectory } from './build-directory.mjs';
import { withReleaseDirectory } from './release-build-safety.mjs';
import {
  validateDistributionConfiguration,
  writeDistributionMetadata,
} from './distribution-metadata.mjs';

const defaultRoot = fileURLToPath(new URL('../', import.meta.url));

export async function prepareRuntime({
  root = defaultRoot,
  debug = false,
  target,
  destination = join(root, 'runtime'),
  stagingRoot = join(root, 'artifacts/runtime-staging'),
  isolatedFrontend = true,
  execute = execFileSync,
} = {}) {
  root = resolve(root);
  destination = resolve(destination);
  stagingRoot = resolve(stagingRoot);
  validateDistributionConfiguration(
    await readJson(await regularFile(root, 'distribution.manifest.json')),
  );
  const result = await withReleaseDirectory(
    root,
    destination,
    async (temporary) => {
      const cargoTarget = await buildDirectory(root, join(root, 'artifacts/build-cache/backend'));
      const npmCache = await buildDirectory(root, join(root, 'artifacts/npm-cache'));
      const options = {
        stdio: 'inherit',
        windowsHide: true,
        env: {
          ...process.env,
          CARGO_TARGET_DIR: cargoTarget,
          CARGO_INCREMENTAL: '0',
          npm_config_cache: npmCache,
          npm_config_ignore_scripts: 'false',
        },
      };
      const profile = debug ? 'debug' : 'release';
      let rustTarget = target;
      if (!rustTarget) {
        const compiler = await execute('rustc', ['-vV'], {
          ...options,
          stdio: 'pipe',
          encoding: 'utf8',
        });
        rustTarget = String(compiler)
          .match(/^host: (.+)$/m)?.[1]
          ?.trim();
        if (!rustTarget) throw new Error('无法确定 Rust 宿主目标');
      }
      if (!/^[a-z0-9_]+(?:-[a-z0-9_]+){2,}$/.test(rustTarget))
        throw new Error('Rust 发行目标必须为普通平台三元组');
      const cargoArgs = [
        'build',
        '--locked',
        '-p',
        'apk-server',
        '--bins',
        '--target-dir',
        cargoTarget,
        '--target',
        rustTarget,
        ...(debug ? [] : ['--release']),
      ];
      const platform = `${process.platform}-${process.arch}`;
      const bin = join(temporary, platform);
      await mkdir(bin);
      const suffix = process.platform === 'win32' ? '.exe' : '';
      const backend = `${platform}/apk-server${suffix}`;
      const validator = `${platform}/validate-plugin${suffix}`;
      await withBuildDirectory(root, cargoTarget, async () => {
        await execute('cargo', cargoArgs, {
          ...options,
          cwd: join(root, 'backend'),
        });
        const backendOutput = await buildDirectory(root, join(cargoTarget, rustTarget, profile));
        await copyFile(
          await regularFile(backendOutput, `apk-server${suffix}`),
          join(temporary, backend),
        );
        await copyFile(
          await regularFile(backendOutput, `validate-plugin${suffix}`),
          join(temporary, validator),
        );
      });
      const npm = npmCommand();
      const buildFrontend = async (frontend, source) => {
        if (source) await installFrontendDependencies(root, source, execute, options);
        await execute(npm.command, [...npm.prefix, 'run', 'build'], { ...options, cwd: frontend });
        await cp(join(frontend, 'dist'), join(temporary, 'web'), {
          recursive: true,
          filter: async (path) => {
            const info = await lstat(path);
            if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory()))
              throw new Error('前端构建输出必须为普通文件和目录');
            return true;
          },
        });
      };
      if (isolatedFrontend) {
        const source = join(root, 'artifacts/build-cache/frontend-source');
        await withBuildDirectory(root, source, async () => {
          const frontend = await copyFrontendForRelease(root, source);
          await buildFrontend(frontend, source);
        });
      } else await buildFrontend(join(root, 'frontend'));
      const pkg = await readJson(join(root, 'package.json'));
      await writeFile(
        join(temporary, 'manifest.json'),
        JSON.stringify(
          {
            format_version: 1,
            version: pkg.version,
            profile,
            capabilities: ['plugin_dependencies_v1'],
            web: 'web',
            platforms: [
              {
                platform: process.platform,
                arch: process.arch,
                backend,
                validator,
                sha256: await sha256(join(temporary, backend)),
                validator_sha256: await sha256(join(temporary, validator)),
              },
            ],
          },
          null,
          2,
        ),
      );
      await writeDistributionMetadata({ root, runtime: temporary });
      return destination;
    },
    { stagingRoot: join(stagingRoot, 'build') },
  );
  console.log(
    `运行包已生成：${process.platform}-${process.arch}，${debug ? 'debug' : 'release'}，包含后端、离线插件校验器和前端资源`,
  );
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.slice(2).some((value) => value !== '--debug'))
    throw new Error('只支持可选 --debug');
  await prepareRuntime({ debug: process.argv.includes('--debug') });
}
