import { lstat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { valid } from 'semver';
import { packagePath, readJson, regularFile } from '../cli/src/paths.mjs';

const fields = new Set([
  'metadata_version',
  'id',
  'kind',
  'name',
  'summary',
  'description',
  'keywords',
  'categories',
  'applies_to',
  'supports_mcp',
  'supports_agent',
  'restart_policy',
  'author',
  'license',
  'homepage',
  'visibility',
]);
const platforms = new Map([
  ['win32', 'windows'],
  ['darwin', 'macos'],
  ['linux', 'linux'],
]);
const fail = (condition, message) => {
  if (!condition) throw new Error(`宿主发行清单：${message}`);
};
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function text(value, label, limit, required = true) {
  fail(typeof value === 'string', `${label}必须为字符串`);
  const result = value.trim();
  fail(
    (!required || result.length > 0) && Buffer.byteLength(result) <= limit,
    `${label}缺失或过长`,
  );
  return result;
}

function list(value, label, limit, required = false) {
  fail(
    Array.isArray(value) && value.length <= limit && (!required || value.length > 0),
    `${label}列表无效`,
  );
  const result = value.map((item) => text(item, label, 256));
  fail(new Set(result.map((item) => item.toLowerCase())).size === result.length, `${label}重复`);
  return result;
}

export function validateDistributionConfiguration(configuration) {
  fail(record(configuration), '固定配置必须为对象');
  for (const key of Object.keys(configuration))
    fail(fields.has(key), `固定配置不支持字段 ${key}，版本、包名、入口和平台必须由真实包派生`);
  fail(configuration.metadata_version === 1, 'metadata_version 必须为 1');
  fail(configuration.id === 'device_forge', 'id 必须为 device_forge，以匹配已有市场发布');
  fail(configuration.kind === 'distribution', 'kind 必须为 distribution');
  const result = {
    metadata_version: 1,
    id: configuration.id,
    kind: configuration.kind,
    name: text(configuration.name, '名称', 160),
    summary: text(configuration.summary, '简介', 400),
    description: text(configuration.description ?? '', '描述', 20000, false),
    keywords: list(configuration.keywords ?? [], '关键词', 64),
    categories: list(configuration.categories ?? [], '分类', 16),
    applies_to: list(configuration.applies_to, '适用项目', 64, true),
    supports_mcp: configuration.supports_mcp,
    supports_agent: configuration.supports_agent,
    restart_policy: configuration.restart_policy,
    author: configuration.author == null ? null : text(configuration.author, '作者', 1024, false),
    license:
      configuration.license == null ? null : text(configuration.license, '许可', 1024, false),
    homepage:
      configuration.homepage == null ? null : text(configuration.homepage, '主页', 2048, false),
    visibility: configuration.visibility ?? 'market',
  };
  fail(
    result.categories.every((item) => /^[a-z0-9_-]+$/.test(item)),
    '分类只能使用小写字母、数字、下划线和连字符',
  );
  fail(['none', 'client', 'server', 'both'].includes(result.supports_mcp), 'supports_mcp 无效');
  fail(typeof result.supports_agent === 'boolean', 'supports_agent 必须为布尔值');
  fail(
    ['none', 'browser_refresh', 'plugin_reload', 'service_restart', 'device_restart'].includes(
      result.restart_policy,
    ),
    'restart_policy 无效',
  );
  fail(['market', 'internal'].includes(result.visibility), 'visibility 无效');
  if (result.homepage) {
    let url;
    try {
      url = new URL(result.homepage);
    } catch {
      fail(false, '主页必须为 HTTP(S) 地址');
    }
    fail(['http:', 'https:'].includes(url.protocol), '主页必须为 HTTP(S) 地址');
  }
  return result;
}

export function createDistributionMetadata({ configuration, packageManifest, runtimeManifest }) {
  const metadata = validateDistributionConfiguration(configuration);
  fail(
    record(packageManifest) && packageManifest.name === '@deviceforge/cli',
    '包名必须为 @deviceforge/cli',
  );
  const version = text(packageManifest.version, '包版本', 80);
  fail(
    valid(version) === version && version === packageManifest.version,
    '包版本必须为有效的 npm 语义版本',
  );
  fail(record(packageManifest.bin), 'package.json 必须声明 bin.deviceforge');
  const entrypoint = text(packageManifest.bin.deviceforge, 'CLI 入口', 1024);
  fail(entrypoint === packageManifest.bin.deviceforge, 'CLI 入口不能包含首尾空白');
  packagePath('.', entrypoint);
  fail(record(runtimeManifest) && runtimeManifest.format_version === 1, '运行清单版本无效');
  fail(runtimeManifest.version === version, 'CLI 与运行包版本不一致，请重新构建运行包');
  fail(
    Array.isArray(runtimeManifest.platforms) && runtimeManifest.platforms.length > 0,
    '运行清单缺少平台',
  );
  const actualPlatforms = [],
    architectures = [];
  for (const entry of runtimeManifest.platforms) {
    fail(record(entry) && platforms.has(entry.platform), '运行清单平台不受支持');
    const architecture = text(entry.arch, '运行架构', 64);
    fail(/^[a-z0-9_]+$/.test(architecture), '运行架构无效');
    actualPlatforms.push(platforms.get(entry.platform));
    architectures.push(architecture);
  }
  return {
    ...metadata,
    version,
    platforms: [...new Set(actualPlatforms)],
    architectures: [...new Set(architectures)],
    details: { package_name: packageManifest.name, entrypoint },
  };
}

export async function writeDistributionMetadata({ root, runtime = join(root, 'runtime') }) {
  const directory = await lstat(runtime);
  fail(directory.isDirectory() && !directory.isSymbolicLink(), '运行目录必须为普通目录');
  const metadata = createDistributionMetadata({
    configuration: await readJson(await regularFile(root, 'distribution.manifest.json')),
    packageManifest: await readJson(await regularFile(root, 'package.json')),
    runtimeManifest: await readJson(await regularFile(runtime, 'manifest.json')),
  });
  await regularFile(root, metadata.details.entrypoint);
  const output = join(runtime, 'market.json');
  try {
    await regularFile(runtime, 'market.json');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    // 悬空链接也不能作为生成清单的写入目标。
    try {
      await lstat(output);
      throw new Error('宿主发行清单：市场清单目标不能为链接');
    } catch (state) {
      if (state.code !== 'ENOENT') throw state;
    }
  }
  await writeFile(output, `${JSON.stringify(metadata, null, 2)}\n`);
  return metadata;
}
