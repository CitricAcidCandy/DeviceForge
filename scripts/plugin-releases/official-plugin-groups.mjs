export const officialPluginGroups = Object.freeze([
  { id: 'ai-assistant', browser: 'deviceforge_ai', servers: ['ai-assistant'] },
  { id: 'android-packages', browser: 'deviceforge_device_apps', servers: ['android-packages'] },
  { id: 'automation', browser: 'deviceforge_automation', servers: ['automation'] },
  { id: 'frida', browser: 'deviceforge_frida', servers: ['frida'] },
  { id: 'harmony-device', browser: 'deviceforge_harmony', servers: ['harmony-device'] },
  { id: 'settings', browser: 'deviceforge_settings', servers: ['settings'] },
  { id: 'terminal', browser: 'deviceforge_terminal', servers: ['terminal'] },
  { id: 'deviceforge_analysis', browser: 'deviceforge_analysis', servers: ['dex-analysis', 'msgpack'] },
  { id: 'marketplace', browser: 'deviceforge_marketplace', servers: ['marketplace'] },
].map((group) => Object.freeze({ ...group, servers: Object.freeze(group.servers) })));

export function officialPluginPlan({ browsers, servers, exclude = [] }) {
  const browserIds = new Set(browsers.map((item) => item.id));
  const serverIds = new Set(servers.map((item) => item.id));
  if (browserIds.size !== browsers.length || serverIds.size !== servers.length)
    throw new Error('官方组件来源身份重复');
  const claimed = new Set();
  const groups = officialPluginGroups.map((group) => {
    if (!browserIds.has(group.browser) || group.servers.some((id) => !serverIds.has(id)))
      throw new Error(`官方组合缺少声明组件：${group.id}`);
    for (const id of [group.browser, ...group.servers]) {
      if (claimed.has(id)) throw new Error(`官方组件重复归属：${id}`);
      claimed.add(id);
    }
    return { id: group.id, browser: group.browser, servers: [...group.servers] };
  });
  for (const { id } of browsers)
    if (!claimed.has(id)) groups.push({ id, browser: id, servers: [] });
  for (const { id } of servers)
    if (!claimed.has(id)) groups.push({ id, browser: null, servers: [id] });
  if (new Set(groups.map((item) => item.id)).size !== groups.length ||
      new Set(exclude).size !== exclude.length || exclude.some((id) => !groups.some((item) => item.id === id)))
    throw new Error('官方发布身份冲突或排除列表无效');
  const selected = groups.filter((group) => !exclude.includes(group.id));
  if (!selected.length) throw new Error('官方发布不能全部排除');
  return selected.sort((first, second) => first.id.localeCompare(second.id, 'en'));
}

export function pluginComposition(components) {
  const kinds = new Set(components.map((component) => component.kind));
  if (!components.length || [...kinds].some((kind) => !['browser', 'server'].includes(kind)))
    throw new Error('插件组件类型无效');
  return kinds.size === 2 ? 'composite' : kinds.has('browser') ? 'browser' : 'server';
}
