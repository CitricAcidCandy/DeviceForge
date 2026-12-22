#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { npmCommand } from '../cli/src/processes.mjs';
import { buildDirectory } from './build-directory.mjs';
import { bundledPluginExclusions } from './bundled-plugin-policy.mjs';
import { packFull } from './pack-full.mjs';
import { packAll } from './pack-all.mjs';
import { checkPackRust } from './pack-rust.mjs';
import { resolveToolInventory } from './plugin-releases/build-official-releases.mjs';
import { localPluginPlan } from './plugin-releases/local-plugin-cache.mjs';
import {
  buildOfficialPluginReleases,
  officialPluginCatalog,
  selectPluginGroups,
} from './plugin-releases/build-official-plugin-releases.mjs';
import { withPackageProgress } from './package-progress.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const usage = [
  'DeviceForge 本地打包（Windows x64）  不改版本、不发布、不启动服务',
  'node scripts/pack-local.mjs list                         列出插件及组件',
  'node scripts/pack-local.mjs plugins ios-device harmony-device',
  'node scripts/pack-local.mjs plugins --all                全部独立插件',
  'node scripts/pack-local.mjs host                         仅宿主和前端',
  'node scripts/pack-local.mjs full                         本体和默认随附插件',
  'node scripts/pack-local.mjs all                          全部插件、完整包、市场服务器',
  '可加 --dry-run 预览，plugins / full / all 可加 --tool-inventory <库存文件.json>',
  '可加 --check 仅检查计划和 Rust 工具链，不编译、不打包',
  'plugins --all 只重打变化的插件，--check 可预览命中情况，--fresh 跳过 ZIP 与浏览器缓存',
].join('\n');

export function parseLocalArgs(args) {
  const {
    values,
    positionals: [mode, ...ids],
  } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      all: { type: 'boolean' },
      fresh: { type: 'boolean' },
      check: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      'tool-inventory': { type: 'string' },
    },
  });
  if (!args.length || values.help) return { mode: 'help' };
  if (!['list', 'plugins', 'host', 'full', 'all'].includes(mode)) throw new Error(usage);
  if (values.check && (values['dry-run'] || mode === 'list'))
    throw new Error('--check 不能与 --dry-run 或 list 同时使用');
  if (mode === 'plugins') {
    if (Boolean(ids.length) === Boolean(values.all))
      throw new Error('请指定插件 ID 或单独使用 --all');
  } else if (ids.length || values.all) throw new Error('只有 plugins 接受插件 ID 或 --all');
  const inventory = values['tool-inventory'];
  if (inventory !== undefined && (!inventory.trim() || mode === 'host' || mode === 'list'))
    throw new Error('工具库存只适用于 plugins、full、all，请提供库存文件路径');
  return {
    mode,
    selected: ids.length ? ids : undefined,
    fresh: !!values.fresh,
    check: !!values.check,
    dryRun: !!values['dry-run'],
    inventory: inventory && resolve(inventory),
  };
}

function packHost() {
  const npm = npmCommand();
  const result = spawnSync(npm.command, [...npm.prefix, 'run', 'pack:cli'], {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error('宿主打包失败，退出状态 ' + (result.signal ?? result.status));
}

export async function runLocal(args, log = console.log) {
  const { mode, selected, fresh, dryRun, inventory, check } = parseLocalArgs(args);
  if (mode === 'help') return log(usage);
  let needsRust = mode !== 'plugins';
  const incremental = mode === 'plugins' && !selected;
  let catalog;
  if (mode !== 'host') {
    catalog = await officialPluginCatalog(root);
    const { groups } = catalog;
    const plan = selected
      ? selectPluginGroups(groups, selected)
      : mode === 'full'
        ? groups.filter((g) => !bundledPluginExclusions().includes(g.id))
        : groups;
    for (const group of plan)
      log(group.id + '  ←  ' + [...group.servers, group.browser].filter(Boolean).join(' + '));
    if (mode === 'list') return;
    needsRust ||= plan.some((group) => group.servers.length > 0);
    if (incremental) log(fresh ? '全部插件重新打包' : '按插件输入和已交付文件摘要复用 ZIP');
    else if (plan.some((g) => g.browser))
      log(fresh ? '浏览器组件强制重编' : '浏览器组件按输入摘要复用，归档和校验照常执行');
    log(
      '共 ' +
        plan.length +
        ' 个插件，服务端 ' +
        plan.flatMap((g) => g.servers).length +
        ' 个，浏览器端 ' +
        plan.filter((g) => g.browser).length +
        ' 个',
    );
    if (inventory) await resolveToolInventory(inventory);
    log(inventory ? '工具库存 ' + inventory : '设备插件自动打包固定依赖，优先复用本机已有的兼容工具');
  }
  const target = {
    host: '.',
    plugins: selected ? 'selected-plugins' : 'plugins',
    full: 'full-package/npm',
    all: '.',
  }[mode];
  log('输出目录 ' + resolve(root, 'artifacts', target));
  if (dryRun) return log('仅预览，未启动构建');
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw new Error('此入口面向 Windows x64');
  const temp = await buildDirectory(root, join(root, 'artifacts/build-cache/local-temp'));
  const cache = await buildDirectory(root, join(root, 'artifacts/npm-cache'));
  process.env.DEVICEFORGE_REUSE_BROWSER_BUILD = fresh ? '0' : '1';
  Object.assign(process.env, {
    CARGO_INCREMENTAL: '0',
    TEMP: temp,
    TMP: temp,
    TMPDIR: temp,
    npm_config_cache: cache,
    DEVICEFORGE_PACKAGE_NPM_CACHE: cache,
  });
  const rust = needsRust && checkPackRust(root, log);
  const local = incremental ? { rust, fresh, log } : undefined;
  if (check) {
    if (local) await localPluginPlan(root, catalog, inventory, local);
    return log('预检完成，未启动构建');
  }
  await withPackageProgress('本地打包 ' + mode, async () => {
    if (mode === 'host') return packHost();
    if (mode === 'full') return packFull({ root, inventory });
    if (mode === 'all') return packAll({ root, inventory });
    const result = await buildOfficialPluginReleases({ root, inventory, selected, local });
    for (const item of result.reports) log(item.id + '@' + item.version + '  ' + item.archive);
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runLocal(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
