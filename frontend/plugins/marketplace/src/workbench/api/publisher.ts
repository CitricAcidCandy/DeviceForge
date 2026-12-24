import type { HostContext, JsonValue } from '@deviceforge/plugin-sdk';

export type Credential = { source: string; plugin_id: string; fingerprint: string };
export type Grant = Omit<Credential, 'source'> & { config_ids: string[] };
export type Status = { sources: string[]; credentials: Credential[] };
export type GrantRequest = { action: 'list' } | { action: 'revoke'; fingerprint: string }
  | ({ action: 'grant' } & Grant);
export function safeEndpoint(value: string, market = false) {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) return false;
    return url.protocol === 'https:' || (url.protocol === 'http:' &&
      (/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(url.hostname) ||
        (market && /^(?:10\.\d+|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d+\.\d+$/.test(url.hostname))));
  } catch { return false; }
}

export const validCode = (value: string) => /^[a-f0-9]{64}$/.test(value);
export const configIds = (text: string) => [...new Set(text.split(/[\s,，]+/).filter(Boolean))];

function record(value: JsonValue | undefined) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('响应格式错误');
  return value;
}
function identity(value: JsonValue) {
  const { plugin_id, fingerprint } = record(value);
  if (typeof plugin_id !== 'string' || !plugin_id.trim() ||
    typeof fingerprint !== 'string' || !validCode(fingerprint)) throw new Error('凭据指纹格式错误');
  return { plugin_id, fingerprint };
}
function credential(value: JsonValue) {
  const { source } = record(value);
  if (typeof source !== 'string') throw new Error('来源格式错误');
  return { source, ...identity(value) };
}
export function publisherApi({ transport, signal }: { transport: HostContext['transport']; signal: AbortSignal }, host: string) {
  async function post(body: JsonValue) {
    signal.throwIfAborted();
    if (!transport) throw new Error('宿主未连接');
    try {
      const result = await transport.request({
        path: '/api/v2/shared-configs', method: 'POST', contentType: 'application/json', body,
      }, signal);
      return record(result.data);
    } catch {
      // 不转发可能包含请求体的宿主或上游错误。
      throw new Error('宿主请求失败');
    }
  }
  return {
    async workstation(source: string, operation: 'status' | 'enable' | 'disable') {
      if (!safeEndpoint(host) || !safeEndpoint(source, true)) throw new Error('请检查市场地址');
      const { lan, enabled } = await post({ action: 'publisher_workstation', source, operation });
      if (typeof lan !== 'boolean' || typeof enabled !== 'boolean') throw new Error('授权状态不可用');
      return { lan, enabled };
    },
    async status(): Promise<Status> {
      const { sources, credentials } = await post({ action: 'publisher_status' });
      if (!Array.isArray(sources) || !Array.isArray(credentials)) throw new Error('状态格式错误');
      const allowed = sources.filter((s): s is string => typeof s === 'string' && safeEndpoint(s, true));
      return { sources: [...new Set(allowed)], credentials: credentials.map(credential).filter(c => allowed.includes(c.source)) };
    },
    async create(source: string, plugin_id: string) {
      if (!safeEndpoint(source, true) || !plugin_id.trim()) throw new Error('请检查市场源和插件 ID');
      const result = credential(await post({ action: 'publisher_create', source, plugin_id }));
      if (result.source !== source || result.plugin_id !== plugin_id) throw new Error('凭据不匹配');
      return result;
    },
    async manage(source: string, manager_token: string, request: GrantRequest): Promise<Grant[]> {
      if (!safeEndpoint(host) || !safeEndpoint(source, true) || !manager_token.trim() ||
        (request.action !== 'list' && !validCode(request.fingerprint)) ||
        (request.action === 'grant' && (!request.plugin_id.trim() || !request.config_ids.length))) {
        throw new Error('请检查授权参数');
      }
      const { grants } = await post({ action: 'publisher_grants', source, manager_token, request });
      if (!Array.isArray(grants)) throw new Error('授权列表格式错误');
      return grants.map(item => {
        const { config_ids } = record(item);
        if (!Array.isArray(config_ids) || !config_ids.every((id): id is string => typeof id === 'string')) {
          throw new Error('配置 ID 格式错误');
        }
        return { ...identity(item), config_ids };
      });
    },
  };
}
