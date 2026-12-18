import type { MarketplaceEntry } from '../../model/index.ts';

export const resourceKey = (entry: MarketplaceEntry) => `${entry.source}:${entry.id}:${entry.version}`;
export type ResourceFamily = 'performance' | 'device' | 'workflow' | 'files' | 'general';
export function resourceFamily(entry: MarketplaceEntry): ResourceFamily {
  const text = `${entry.name} ${entry.id} ${entry.keywords.join(' ')} ${entry.categories.join(' ')}`.toLowerCase();
  if (/性能|采样|帧率|耗时|performance|profil|fps|cpu/u.test(text)) return 'performance';
  if (/文件|传输|导出|file|transfer|export/u.test(text)) return 'files';
  if (/工作流|流程|编排|自动化|workflow|automation|pipeline/u.test(text)) return 'workflow';
  if (/投屏|设备|device|mirroring/u.test(text)) return 'device';
  return 'general';
}
export const familyStyles: Record<ResourceFamily, string> = {
  performance: 'bg-[#F4EFFB] text-[#8055A1]',
  device: 'bg-[#EAF2F6] text-[#4D7896]',
  workflow: 'bg-[#FCF1D9] text-[#8B681C]',
  files: 'bg-[#E5F1EB] text-[#38755B]',
  general: 'bg-[#F0EDF5] text-[#6C5984]',
};
export interface StudioCoverIdentity { label: string; }
const coverLabels: Record<ResourceFamily, string> = {
  performance: '性能', device: '设备', workflow: '自动化', files: '文件', general: '插件',
};
export function studioCoverIdentity(entry: MarketplaceEntry): StudioCoverIdentity {
  if (entry.kind === 'config') return { label: '配置' };
  if (entry.kind === 'distribution') return { label: '分发包' };
  const label = coverLabels[resourceFamily(entry)];
  return { label: label === '插件' && entry.kind === 'tool' ? '工具' : label };
}
const platformLabels: Record<string, string> = { windows: 'Windows', macos: 'macOS', linux: 'Linux', android: 'Android', ios: 'iOS' };
export const platformName = (value: string) => platformLabels[value.toLowerCase()] ?? value;
export function distinctSummary(entry: MarketplaceEntry) {
  const normalize = (value: string) => value.normalize('NFKC').replace(/[\s_\-·]/gu, '').toLocaleLowerCase();
  return normalize(entry.summary) === normalize(entry.name) ? '' : entry.summary.trim();
}

const installedSummaryPrefixes: Readonly<Record<string, string>> = {
  deviceforge_files: '可热拔插的文件工作区，支持 ',
  deviceforge_tasks: '可热拔插的任务工作区，支持',
  deviceforge_devices: '可热拔插的设备工作区，保留',
  deviceforge_performance: '可热拔插的性能工作区，保留',
};

export function installedCardSummary(entry: MarketplaceEntry) {
  const summary = distinctSummary(entry);
  if (entry.details['bundled'] !== true || !Object.hasOwn(installedSummaryPrefixes, entry.id)) return summary;
  const prefix = installedSummaryPrefixes[entry.id];
  // 只省略已核对随附原文中的共性前缀，变更过的文案与第三方资料保持原样。
  if (!prefix || !summary.startsWith(prefix)) return summary;
  return summary.slice(prefix.length).trimStart() || summary;
}
