import type { JsonValue } from './types.ts';

export function validateImportJson(raw: string): Record<string, JsonValue> {
  const value = JSON.parse(raw, (_, item) => {
    if (typeof item === 'number' && !Number.isFinite(item)) throw new Error('JSON 数值超出范围');
    return item;
  });
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('配置必须是 JSON 对象');
  return value;
}

export function exportJson(value: JsonValue): string {
  return JSON.stringify(value, null, 2);
}

export function sourceUrl(raw: string): string {
  const source = raw.trim();
  const invalid = new Error('请填写不含凭据、查询参数和片段的 HTTP(S) 市场地址');
  if (!/^https?:\/\/[^/]/i.test(source) || /[\s@\\?#\x00-\x1f]/.test(source)
    || new TextEncoder().encode(source).length > 2048) throw invalid;
  try {
    new URL(source);
  } catch {
    throw invalid;
  }
  // The server identifies sources by their original spelling, minus trailing slashes.
  return source.replace(/\/+$/, '');
}

const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\w.-]+))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const maxComponent = (1n << 64n) - 1n;

export function suggestNextVersion(currentVersion?: string | null): string {
  const match = semver.exec(currentVersion?.trim() ?? '');
  if (!match || match[4]?.split('.').some(id => !id || /_|^0\d+$/.test(id))) return '1.0.0';
  const parts = match.slice(1, 4);
  if (parts.some(part => part.length > 20 || BigInt(part) > maxComponent)) return '1.0.0';
  const [major, minor, patch] = parts.map(BigInt) as [bigint, bigint, bigint];
  if (patch < maxComponent) return [major, minor, patch + 1n].join('.');
  if (minor < maxComponent) return [major, minor + 1n, 0].join('.');
  if (major < maxComponent) return [major + 1n, 0, 0].join('.');
  throw new Error('版本号已达上限');
}
