import { readHostError, type HostContext, type PluginJsonRequest } from '@deviceforge/plugin-sdk';
import type { createConfigClient } from '@deviceforge/business-kit/shared-configs';

const path = '/api/v2/shared-configs';
type Connection = { signal: AbortSignal; transport: HostContext['transport'] };

// HostError 不携带 HTTP 错误体。只补查同一来源的最新条目，不重放发布请求或令牌。
async function latest(transport: NonNullable<Connection['transport']>, signal: AbortSignal, id: string, source: string) {
  const query = (body: PluginJsonRequest['body'] & object) =>
    transport.request({ path, method: 'POST', body, contentType: 'application/json' }, signal);
  // 传 id 会返回所有历史版本；按来源查询才是每项的当前版本。
  const { data } = await query({ action: 'catalog', source });
  if (!data || typeof data !== 'object' || !('entries' in data) || !Array.isArray(data.entries)) return;
  for (const item of data.entries) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || item.id !== id ||
      (item.source && item.source !== source) || typeof item.version !== 'string') continue;
    const result = await query({ action: 'fetch_version', id, source, version: item.version });
    return result.data;
  }
}

export function configTransport(connection: Connection): Parameters<typeof createConfigClient>[0] {
  const { transport } = connection;
  if (!transport) return {};
  return {
    async request(spec, caller) {
      const signal = AbortSignal.any([caller, connection.signal]);
      signal.throwIfAborted();
      if (spec.path === path + '/events') {
        const { data } = await transport.stream({ path: spec.path, method: 'GET', headers: { accept: 'text/event-stream' } }, signal);
        return new Response(data, { headers: { 'content-type': 'text/event-stream' } });
      }
      if (spec.path !== path) throw new Error('无效的共享配置接口');
      const body = spec.body ? JSON.parse(spec.body) : undefined;
      try {
        const { data } = await transport.request({
          path, method: spec.method, ...(body === undefined ? {} : { body, contentType: 'application/json' }),
        }, signal);
        return Response.json({ data });
      } catch (error) {
        signal.throwIfAborted();
        const host = readHostError(error);
        if (!host || !host.status) throw error;
        const { status, code, message } = host;
        let details;
        if ((status === 409 || code === 'conflict') && body?.action === 'publish' &&
          typeof body.id === 'string' && typeof body.source === 'string') {
          details = await latest(transport, signal, body.id, body.source).catch(() => undefined);
          signal.throwIfAborted();
        }
        return Response.json({ error: { code, message, details } }, { status });
      }
    },
  };
}
