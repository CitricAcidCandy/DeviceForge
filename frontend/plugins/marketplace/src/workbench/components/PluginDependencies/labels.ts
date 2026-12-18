import type { DependencyPolicy, PluginDependency } from '../../dependencies/index.ts';

export const dependencyHint = '安装插件时会自动检测依赖。批量安装只处理缺失或未通过校验且可自动安装的必需项。失败项请逐项重试，可选项按需安装。若提示「需要配置」，请另行补齐插件配置。';
export const statusLabels = { ready: '已就绪', missing: '缺失', incompatible: '未通过校验', failed: '检测或安装失败' };
export const sourceLabels = { environment: '电脑环境', shared: '共享工具', local: '插件本地' };
export const policyLabels: Record<DependencyPolicy, string> = {
  auto: '自动管理',
  prefer: '优先手动',
  pinned: '强制指定',
};

export function installLabel(item: PluginDependency) {
  if (item.status === 'incompatible') return '安装兼容版本';
  if (item.status === 'failed') return '重试安装';
  return item.required ? '安装此依赖' : '安装可选依赖';
}
