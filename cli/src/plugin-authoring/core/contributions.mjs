// 只校验声明的贡献标识，不导入或执行插件入口。
const groups = ['components', 'modules', 'commands', 'services', 'beforeTaskSubmit', 'themes'];
function describe(value) {
  const short = value.slice(0, 200);
  const escaped = JSON.stringify(short).replace(/[\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/gu,
    (character) => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
  return escaped + (value.length > 200 ? '（已截断）' : '');
}

export function normalizeContributionIds(pluginId, value) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`浏览器组件 ${pluginId} 的 contributions 必须为贡献类型与标识数组组成的对象`);
  const unknown = Object.keys(value).find((key) => !groups.includes(key));
  if (unknown !== undefined) throw new Error(`浏览器组件 ${pluginId} 的 contributions 含未知类型 ${describe(unknown)}`);
  const seen = new Map();
  const normalized = {};
  for (const group of groups) {
    if (!Object.hasOwn(value, group)) continue;
    const entries = value[group];
    if (!Array.isArray(entries)) throw new Error(`浏览器组件 ${pluginId} 的 contributions.${group} 必须为标识字符串数组`);
    normalized[group] = entries.map((id, index) => {
      const path = `${group}[${index}]`;
      if (typeof id !== 'string') throw new Error(`浏览器组件 ${pluginId} 的 contributions.${path} 必须为标识字符串`);
      if (!/^[a-z][a-z0-9._-]{0,199}$/.test(id))
        throw new Error(`浏览器组件 ${pluginId} 的 contributions.${path} 标识 ${describe(id)} 格式无效：须以小写字母开头，仅含小写字母、数字和 ._-，最多200字符`);
      if (!id.startsWith(pluginId + '.'))
        throw new Error(`浏览器组件 ${pluginId} 的 contributions.${path} 标识 ${describe(id)} 超出命名空间：须以 ${pluginId}. 开头`);
      const previous = seen.get(id);
      if (previous !== undefined)
        throw new Error(`浏览器组件 ${pluginId} 的贡献标识 ${describe(id)} 重复：contributions.${path} 与 contributions.${previous} 冲突，不同贡献类型也不能共用同一标识`);
      seen.set(id, path);
      return id;
    });
  }
  return normalized;
}
