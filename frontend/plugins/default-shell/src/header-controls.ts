import type { HostContext } from '@deviceforge/plugin-sdk';

export const menuItems = {
  'more.reconnect': '重新连接服务器',
  'more.motion': '减少动态效果',
  'more.settings': '主题与设置',
  'more.market': '管理插件',
} as const;

export function registerHeaderControls(context: HostContext) {
  const navigation = context.navigation;
  if (!navigation?.registerControl) return;
  const path = ['顶栏'];
  for (const [id, title, keywords] of [
    ['navigation', '侧边导航', ['展开', '折叠', '打开导航']],
    ['search', '搜索页面', ['Ctrl K', '页面搜索']],
    ['focus', '专注模式', ['退出专注']],
    ['more', '更多设置', ['菜单']],
  ] as const) {
    const handle = navigation.registerControl({ id, title, keywords, path, publicAnchor: true,
      type: id === 'search' ? 'input' : 'button' });
    context.onDispose(handle.dispose);
    if (id !== 'more') continue;
    for (const [item, label] of Object.entries(menuItems)) {
      const child = navigation.registerControl({
        id: item, title: label, publicAnchor: true, parentLocationId: handle.locationId,
        type: item === 'more.motion' ? 'switch' : 'menuitem',
      });
      context.onDispose(child.dispose);
    }
  }
}
