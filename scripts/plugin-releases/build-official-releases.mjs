// 共享 Cargo 获准后显式执行；输出目录由发行入口固定覆盖，冻结本轮输入字节。
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packNativePlugins } from '../native-plugin-package.mjs';
import { officialSources } from './official.mjs';
import { officialTools } from './tool-inventory.mjs';
import { verifiedOfficialSources } from './official-sources.mjs';
import { prepareOfficialInputs } from './prepare-official-inputs.mjs';
import { packRelease, verifyReleaseDirectory, jsonBytes } from './pack.mjs';
import { readJson, measureFile } from './io.mjs';
import { completeOfficialSources } from './complete-official-sources.mjs';
import { withBuildDirectory } from '../build-directory.mjs';

export async function resolveToolInventory(inventory, { redistributionRequired = true } = {}) {
  if (inventory === undefined) return { format_version: 1, platform: 'win32-x64', tools: {} };
  const stock = await readJson(resolve(inventory));
  if (redistributionRequired && stock.redistribution_ready !== true)
    throw new Error('显式工具库存必须声明 redistribution_ready === true 才能再分发');
  if (
    stock.format_version !== 1 ||
    stock.platform !== 'win32-x64' ||
    !stock.tools ||
    typeof stock.tools !== 'object' ||
    Array.isArray(stock.tools)
  )
    throw new Error('工具库存格式或平台不符');
  return stock;
}

// 只补齐所选插件的固定归档。显式库存仍须先通过再分发检查，不从 PATH 收集程序。
export function releaseTools(root, inventory, stock, selected) {
  const tools = Object.create(null);
  for (const [id, tool] of Object.entries(stock.tools)) {
    if (!tool || typeof tool.file !== 'string') throw new Error(`工具库存缺少归档路径：${id}`);
    tools[id] = { ...tool, file: resolve(dirname(resolve(inventory)), tool.file) };
  }
  for (const { required_tools = [], optional_tools = [] } of selected) {
    for (const key of [...required_tools, ...optional_tools]) {
      if (!Object.hasOwn(officialTools, key) || verifiedOfficialSources(key).length) continue;
      const pinned = officialTools[key];
      tools[key] ??= { ...pinned, file: resolve(root, 'artifacts/dependency-stock', pinned.file) };
      if (key === 'hoscrcpy' && (tools[key].sha256 !== pinned.sha256 || tools[key].format !== 'file'))
        throw new Error('HOScrcpy SDK 必须与投屏桥接程序固定的摘要一致');
    }
  }
  return tools;
}

export async function buildOfficialReleases({
  destination,
  inventory,
  runtimeDirectory,
  redistributionRequired = false,
  exclude = [],
  root = fileURLToPath(new URL('../../', import.meta.url)),
}) {
  const output = resolve(destination);
  root = resolve(root);
  const stock = await resolveToolInventory(inventory, { redistributionRequired });
  const all = (await officialSources(root)).reports;
  if (
    !Array.isArray(exclude) ||
    new Set(exclude).size !== exclude.length ||
    exclude.some((id) => !all.some((item) => item.id === id))
  )
    throw new Error('排除插件必须为不重复的官方插件ID');
  const official = all.filter((item) => !exclude.includes(item.id));
  if (!official.length) throw new Error('完整发行不能排除全部官方插件');
  const tools = releaseTools(root, inventory, stock, official);
  for (const id of new Set(official.flatMap((item) => [...item.required_tools, ...item.optional_tools]))) {
    if (!tools[id]) continue;
    const info = await measureFile(tools[id].file).catch((cause) => {
      throw new Error(`无法读取依赖 ${id}，请准备归档 ${tools[id].file} 或指定 --tool-inventory`, { cause });
    });
    if (info.sha256 !== tools[id].sha256 || info.size !== tools[id].size)
      throw new Error(`依赖 ${id} 的大小或 SHA-256 与库存不符`);
  }
  const ids = official.map((item) => item.id);
  return withBuildDirectory(
    root,
    output,
    async () => {
      const stockPath = join(output, 'tool-inventory.json');
      await writeFile(stockPath, jsonBytes({ ...stock, tools }), { flag: 'wx' });
      const nativeDirectory = join(output, 'native-components');
      const componentPath = join(output, 'native-results.json');
      const native = await packNativePlugins({
        root,
        destination: nativeDirectory,
        runtimeDirectory,
        selected: ids,
        stagingRoot: join(output, 'native-staging'),
      });
      const frozen = [];
      for (const item of native) frozen.push({ ...item, ...(await measureFile(item.archive)) });
      await writeFile(componentPath, jsonBytes(frozen), { flag: 'wx' });
      const inputDirectory = join(output, 'inputs');
      await prepareOfficialInputs({
        components: componentPath,
        inventory: stockPath,
        destination: inputDirectory,
        root,
        selected: ids,
      });
      const releases = join(output, 'releases');
      await mkdir(releases);
      const reports = [];
      for (const { id, directory: sourceDirectory } of official) {
        console.log(`开始打包官方发布：${id}`);
        const directory = join(releases, id);
        const source = completeOfficialSources(
          await readJson(join(root, 'backend/plugins', sourceDirectory, 'release.json')),
        );
        const preparedSource = join(inputDirectory, `${id}-source.json`);
        await writeFile(preparedSource, jsonBytes(source), { flag: 'wx' });
        const packed = await packRelease({
          source: preparedSource,
          inputs: join(inputDirectory, `${id}.json`),
          destination: directory,
          platform: 'win32-x64',
        });
        const verified = await verifyReleaseDirectory(directory);
        reports.push({
          ...packed,
          resources_verified: verified.files.size,
          directory_verified: true,
        });
        await writeFile(
          join(output, 'release-progress.json'),
          jsonBytes({ complete: false, reports }),
        );
      }
      const report = {
        complete: reports.length === ids.length,
        platform: 'win32-x64',
        reports,
        native_components: frozen,
        excluded_plugins: exclude,
        real_host_installed: false,
        market_published: false,
        device_verified: false,
      };
      await writeFile(join(output, 'build-report.json'), jsonBytes(report), { flag: 'wx' });
      return report;
    },
    { reset: true },
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [destination, inventory] = process.argv.slice(2);
  if (!destination || process.argv.length > 4)
    throw new Error(
      '用法：node build-official-releases.mjs artifacts内输出目录 [已确认可再分发的工具库存.json]',
    );
  console.log(JSON.stringify(await buildOfficialReleases({ destination, inventory }), null, 2));
}
