import { isRecord } from '@deviceforge/business-kit/api';
import type { MarketplacePublishEntry } from '../../model/index.ts';
import { importedMetadata } from './metadata.ts';
import { jsonObject, safeRelativePath } from './rules.ts';
import type { ArchiveFile } from './types.ts';

export function requireDistributionKind(files: readonly ArchiveFile[], prefix: string, kind: string): void {
  if (kind === 'distribution') return;
  const file = files.find(item => item.path === `${prefix}runtime/market.json`)
    ?? files.find(item => item.path === `${prefix}market.json`);
  if (!file) return;
  const value = jsonObject(file.bytes, '市场清单');
  if (value['kind'] === 'distribution') throw new Error('这是分发包，请将资源类型选择为分发包后继续');
}

export function distributionMetadata(files: readonly ArchiveFile[], prefix: string): MarketplacePublishEntry | null {
  const embedded = files.find(file => file.path === `${prefix}runtime/market.json`);
  const root = files.find(file => file.path === `${prefix}market.json`);
  if (embedded && root) throw new Error('分发包包含两份市场清单，请保留一份明确的发行资料');
  const entry = importedMetadata(embedded ?? root);
  if (embedded && entry?.kind !== 'distribution') throw new Error('宿主发行清单的类型必须为分发包');
  if (entry) checkDistributionIdentity(files, prefix, entry, !!embedded);
  return entry;
}

export function checkDistributionIdentity(
  files: readonly ArchiveFile[], prefix: string, metadata: MarketplacePublishEntry, requirePackage = false,
): void {
  const host = files.some(file => file.path === `${prefix}runtime/market.json`) || metadata.details['package_name'] === '@deviceforge/cli';
  if (!requirePackage && !host && prefix !== 'package/') return;
  const file = files.find(file => file.path === `${prefix}package.json`);
  if (!file) {
    if (requirePackage || host || prefix === 'package/') throw new Error('宿主分发包缺少 package.json');
    return;
  }
  const pkg = jsonObject(file.bytes, 'package.json');
  const bins = pkg.bin;
  const declared = typeof bins === 'string' ? [bins] : isRecord(bins)
    ? pkg.name === '@deviceforge/cli' ? [bins['deviceforge']] : Object.values(bins) : [];
  const entrypoint = metadata.details['entrypoint'];
  if (typeof entrypoint !== 'string' || !declared.some(value =>
    typeof value === 'string' && value.replace(/^\.\//u, '') === entrypoint))
    throw new Error('npm 分发包的启动入口与市场清单不一致');
  const path = safeRelativePath(entrypoint);
  if (!files.some(item => item.path === prefix + path)) throw new Error('npm 分发包的启动文件不存在');
  if (metadata.kind !== 'distribution' || metadata.version !== pkg.version ||
      metadata.details['package_name'] !== pkg.name || metadata.details['entrypoint'] !== path)
    throw new Error('市场版本、npm 包名或启动入口与包内清单不一致');
  const runtimeFile = files.find(item => item.path === `${prefix}runtime/manifest.json`);
  if (runtimeFile) {
    const runtime = jsonObject(runtimeFile.bytes, 'runtime/manifest.json');
    if (runtime.version !== pkg.version) throw new Error('宿主运行清单与 npm 包版本不一致');
  }
}
