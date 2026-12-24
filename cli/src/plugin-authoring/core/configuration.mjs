// 提前核对配置声明结构；完整 JSON Schema 语义仍由安装宿主验证。
import semver from 'semver';
import { utf8Length } from './encoding.mjs';
import { fields } from './market.mjs';

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function subscriptionId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,98}$/.test(value);
}

// 宿主 VersionReq 用逗号连接比较条件，不支持 npm 的 ||、连字符范围或以空格连接条件。
function subscriptionVersion(value) {
  if (typeof value !== 'string') return false;
  const parts = value.split(',');
  return parts.every((part) => {
    const term = part.trim();
    if (['*', 'x', 'X'].includes(term)) return parts.length === 1;
    return /^(?:[~^=]|[<>]=?)? *[0-9][0-9A-Za-z.*+-]*$/.test(term) && semver.validRange(term) !== null;
  });
}

function marketSource(value) {
  if (typeof value !== 'string' || !/^https?:\/\/[^/]+/i.test(value) || /[\s\\?#]/.test(value)) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password;
  } catch {
    return false;
  }
}

export function validateConfigSubscriptions(value, componentId) {
  const label = `组件 ${componentId} config_subscriptions`;
  if (!Array.isArray(value)) throw new Error(`${label} 必须为数组`);
  const ids = new Set();
  value.forEach((item, index) => {
    const path = `${label}[${index}]`;
    fields(item, ['id', 'version', 'required', 'auto_update', 'allow_local_override', 'protected_fields',
      'array_merge', 'schema_version', 'schema', 'defaults', 'source'], path);
    if (!subscriptionId(item.id)) throw new Error(`${path}.id 配置标识无效`);
    if (ids.has(item.id)) throw new Error(`${path}.id 重复`);
    ids.add(item.id);
    if (item.version !== undefined && !subscriptionVersion(item.version))
      throw new Error(`${path}.version 必须为 SemVer 版本或范围`);
    for (const key of ['required', 'auto_update', 'allow_local_override']) {
      if (item[key] !== undefined && typeof item[key] !== 'boolean') throw new Error(`${path}.${key} 必须为布尔值`);
    }
    const names = item.protected_fields;
    if (names !== undefined && (!Array.isArray(names) || names.some((name) => typeof name !== 'string' || !name.trim()) ||
        new Set(names).size !== names.length))
      throw new Error(`${path}.protected_fields 必须为不重复的非空字段名数组`);
    const merge = item.array_merge;
    if (merge !== undefined && !['replace', 'append'].includes(merge) &&
        !(typeof merge === 'string' && merge.startsWith('key:') && subscriptionId(merge.slice(4))))
      throw new Error(`${path}.array_merge 仅支持 replace、append 或 key:<字段名>`);
    if (item.schema_version !== undefined && (!Number.isSafeInteger(item.schema_version) || item.schema_version < 1))
      throw new Error(`${path}.schema_version 必须为正整数`);
    if (item.schema !== undefined && !object(item.schema) && typeof item.schema !== 'boolean')
      throw new Error(`${path}.schema 必须为 JSON Schema 对象或布尔值`);
    if (item.defaults !== undefined && !object(item.defaults)) throw new Error(`${path}.defaults 必须为对象`);
    if (item.source !== undefined && !marketSource(item.source))
      throw new Error(`${path}.source 必须为不含凭据、查询或片段的 HTTP(S) 地址`);
  });
}

export function configurationDefinition(value, componentId) {
  const label = `组件 ${componentId} configuration`;
  fields(value, ['version', 'schema', 'defaults', 'apply_policy', 'legacy_filename'], label);
  if (!Number.isInteger(value.version) || value.version < 1 || value.version > 0xffffffff)
    throw new Error(`${label}.version 必须为1至4294967295的整数`);
  if (!object(value.schema) || value.schema.type !== 'object')
    throw new Error(`${label}.schema 必须为 type:object 的 JSON Schema 对象`);
  if (!object(value.defaults)) throw new Error(`${label}.defaults 必须为对象`);
  const policy = value.apply_policy === undefined ? 'next_invocation' : value.apply_policy;
  if (!['next_invocation', 'plugin_reload'].includes(policy))
    throw new Error(`${label}.apply_policy 仅支持 next_invocation 或 plugin_reload`);
  const required = value.schema.required ?? [];
  if (!Array.isArray(required) || required.some((name) => typeof name !== 'string') ||
      new Set(required).size !== required.length)
    throw new Error(`${label}.schema.required 必须为不重复的字段名数组`);
  // 默认配置可缺少使用者必填值；保存和运行时再校验完整模式，不强迫作者填示例地址。
  const legacy = value.legacy_filename;
  if (legacy !== undefined && legacy !== null && (typeof legacy !== 'string' || !legacy ||
      utf8Length(legacy) > 180 || /[/\\:]/.test(legacy) || legacy === '.' || legacy === '..'))
    throw new Error(`${label}.legacy_filename 必须为180字节以内、不含路径的文件名`);
  return { ...structuredClone(value), apply_policy: policy };
}
