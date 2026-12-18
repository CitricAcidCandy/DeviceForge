import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDirectory, withBuildDirectory } from './build-directory.mjs';
import { buildOfficialPluginReleases } from './plugin-releases/build-official-plugin-releases.mjs';
import { buildResourceServer } from './build-resource-server.mjs';
import { packFull } from './pack-full.mjs';
import { jsonBytes } from './plugin-releases/pack.mjs';
import { assertReleaseSourceBaseline } from './plugin-releases/source-baseline.mjs';
import { withPackageProgress } from './package-progress.mjs';

const defaultRoot = fileURLToPath(new URL('../', import.meta.url));

export async function packAll({ root = defaultRoot, inventory } = {}, dependencies = {}) {
  root = resolve(root);
  return withBuildDirectory(root, join(root, 'artifacts/build-cache/all'), async (output) => {
    const npmCache = await buildDirectory(root, join(root, 'artifacts/npm-cache'));
    const temporary = await buildDirectory(root, join(root, 'artifacts/build-cache/temporary'));
    const keys = { npm_config_cache: npmCache, TEMP: temporary, TMP: temporary, TMPDIR: temporary };
    const previous = Object.fromEntries(Object.keys(keys).map((key) => [key, process.env[key]]));
    Object.assign(process.env, keys);
    try {
      await writeFile(join(output, 'build-report.json'), jsonBytes({ complete: false }));
      const releases = await withPackageProgress('1/3 全部官方插件', () =>
        (dependencies.buildOfficialPluginReleases ?? buildOfficialPluginReleases)({ root, inventory }));
      const runtime = await withPackageProgress('2/3 完整 npx 包', () =>
        (dependencies.packFull ?? packFull)({ root, inventory }, { releaseReport: releases }));
      const verify = () => (dependencies.assertReleaseSourceBaseline ?? assertReleaseSourceBaseline)(root, releases.source_baseline);
      await verify();
      const marketplace = await withPackageProgress('3/3 独立市场服务器', () =>
        (dependencies.buildResourceServer ?? buildResourceServer)({ root }));
      await verify();
      const report = {
        complete: true, platform: 'win32-x64', plugins: releases.reports,
        runtime, marketplace, market_published: false, services_replaced: false,
      };
      await writeFile(join(output, 'build-report.json'), jsonBytes(report));
      console.log(`全部交付已生成：${releases.reports.length} 个插件；完整包 ${runtime.archive}；市场 ${marketplace}`);
      return report;
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--tool-inventory'))
    throw new Error('用法：npm run pack:all -- [--tool-inventory 工具库存.json]');
  packAll({ ...(args.length ? { inventory: resolve(args[1]) } : {}) }).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
