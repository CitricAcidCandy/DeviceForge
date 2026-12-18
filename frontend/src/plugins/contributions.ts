import type { PluginContributions } from '../plugin-sdk/index.ts';
import { isThemeContribution } from './themes/rules.ts';

type ContributionKind = 'components' | 'modules' | 'commands' | 'services' | 'beforeTaskSubmit' | 'themes';
const contributionKinds: readonly ContributionKind[] = [
  'components', 'modules', 'commands', 'services', 'beforeTaskSubmit', 'themes',
];
export function contributionIdentities(value: PluginContributions): readonly { id: string; path: string }[] {
  return contributionKinds.flatMap((kind) => (value[kind] ?? []).map((entry, index) => ({
    id: entry.id, path: `${kind}[${index}].id`,
  })));
}
export function describeContributionId(value: string): string {
  // 错误只回显有界的标识片段，控制及双向字符转义，避免破坏界面和日志。
  const quoted = JSON.stringify(value.slice(0, 200)).replace(
    /[\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/gu,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  return value.length <= 200 ? quoted : `${quoted}（已截断，原长${value.length}字符）`;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function array(value: unknown, check: (entry: Record<string, unknown>) => boolean): boolean {
  return (
    value === undefined ||
    (Array.isArray(value) &&
      value.every(
        (entry: unknown) => record(entry) && typeof entry.id === 'string' && check(entry),
      ))
  );
}
export function isPluginContributions(value: unknown): value is PluginContributions {
  return (
    record(value) &&
    array(value.themes, isThemeContribution) &&
    array(
      value.components,
      (entry) =>
        typeof entry.slot === 'string' &&
        typeof entry.title === 'string' &&
        typeof entry.mount === 'function' &&
        (entry.mode === undefined || entry.mode === 'append' || entry.mode === 'replace'),
    ) &&
    array(
      value.modules,
      (entry) =>
        typeof entry.route === 'string' &&
        typeof entry.title === 'string' &&
        typeof entry.mount === 'function',
    ) &&
    array(
      value.commands,
      (entry) => typeof entry.title === 'string' && typeof entry.execute === 'function',
    ) &&
    array(
      value.services,
      (entry) => typeof entry.version === 'string' && typeof entry.invoke === 'function',
    ) &&
    array(
      value.beforeTaskSubmit,
      (entry) =>
        typeof entry.transform === 'function' &&
        (entry.priority === undefined ||
          (typeof entry.priority === 'number' && Number.isSafeInteger(entry.priority))),
    )
  );
}
export function validatePluginContributions(pluginId: string, value: PluginContributions): void {
  if (!isPluginContributions(value)) throw new Error('扩展贡献结构无效');
  const ids = new Map<string, string>();
  for (const entry of contributionIdentities(value)) {
    const subject = `插件 ${describeContributionId(pluginId)} 的扩展贡献 ${entry.path} 标识 ${describeContributionId(entry.id)}`;
    if (!/^[a-z][a-z0-9._-]{0,199}$/.test(entry.id))
      throw new Error(`${subject} 格式无效：必须以小写字母开头，仅含小写字母、数字、点、下划线或连字符，最多200个ASCII字符`);
    if (!entry.id.startsWith(`${pluginId}.`))
      throw new Error(`${subject} 超出插件命名空间：必须以 ${describeContributionId(`${pluginId}.`)} 开头`);
    const first = ids.get(entry.id);
    if (first !== undefined)
      throw new Error(`${subject} 重复：${entry.path} 与 ${first} 使用相同ID；组件、模块、命令、服务、任务钩子和主题之间也必须唯一`);
    ids.set(entry.id, entry.path);
  }
  for (const entry of [
    ...(value.components ?? []),
    ...(value.modules ?? []),
    ...(value.commands ?? []),
  ]) {
    if (!entry.title.trim()) throw new Error('扩展入口标题不能为空');
  }
  for (const entry of value.components ?? [])
    if (!/^[a-z][a-z0-9._-]{0,199}$/.test(entry.slot)) throw new Error('组件槽位标识无效');
  for (const entry of value.modules ?? [])
    if (!entry.route.startsWith('/') || entry.route.startsWith('//') || /[?#\\]/.test(entry.route))
      throw new Error('模块路由必须为宿主路径');
  for (const entry of value.services ?? [])
    if (!entry.version.trim()) throw new Error('公开服务版本不能为空');
}
