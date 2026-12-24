export interface PluginClassification {
  readonly projects: readonly string[];
  readonly scopes: readonly string[];
  readonly categories: readonly string[];
}

export const emptyClassification: PluginClassification = { projects: [], scopes: [], categories: [] };

export function parseClassification(value: unknown, options = false): Partial<PluginClassification> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('插件分类格式无效');
  const result: Partial<Record<keyof PluginClassification, string[]>> = {};
  for (const [key, items] of Object.entries(value)) {
    if ((key !== 'projects' && key !== 'scopes' && key !== 'categories') || !Array.isArray(items)) throw new Error('插件分类字段无效');
    const names = new Map<string, string>();
    for (const raw of items) {
      const item = typeof raw === 'string' ? raw.trim() : '';
      if (!item || /\p{Cc}/u.test(item) || new TextEncoder().encode(item).length > 100) throw new Error('分类名称须为 1–100 字节的文本');
      if (!options && ((key === 'projects' && item === '通用') || (key === 'scopes' && item === '未分类'))) continue;
      if (!names.has(item.toLowerCase())) names.set(item.toLowerCase(), item);
    }
    if (!options && names.size > 16) throw new Error('每个分类维度最多 16 项');
    result[key] = [...names.values()];
  }
  if (options && (!result.projects || !result.scopes || !result.categories)) throw new Error('市场分类选项缺失');
  return result;
}

export function readClassification(details: Record<string, unknown>): PluginClassification {
  try { return { ...emptyClassification, ...parseClassification(details['classification'] ?? {}) }; }
  catch { return emptyClassification; }
}
