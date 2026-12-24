import type { ApiClient, Endpoint } from '../../../services/api/index.ts';

export interface Snapshot {
  plugin: string; id: string; source: string; version: string; remote_version: string;
  sha256: string; content: unknown; effective: unknown; personal: unknown; workspace: unknown;
  error: string | null; checked_at: number; auto_update: boolean; locked: boolean;
  enabled: boolean; required: boolean; requirement: string; schema: unknown;
}
export interface Directory { items: Snapshot[]; auto: boolean; interval_secs: number; sources: string[] }
export interface Command {
  action: 'refresh' | 'settings' | 'subscribe' | 'unsubscribe' | 'override' | 'workspace' | 'cancel';
  plugin?: string; id?: string; value?: unknown;
}
const path = '/api/v2/shared-configs';
const endpoint: Endpoint<Command | undefined, Directory> = {
  request: command => command
    ? { path, method: 'POST', contentType: 'application/json', body: JSON.stringify(command) }
    : { path, method: 'GET' },
  decode(value): value is Directory {
    const data = value as Partial<Directory> | null;
    return Array.isArray(data?.items) && data.items.every(s => typeof s?.plugin === 'string' && typeof s.id === 'string')
      && typeof data.auto === 'boolean' && Number.isSafeInteger(data.interval_secs)
      && Array.isArray(data.sources) && data.sources.every(s => typeof s === 'string');
  },
};
export async function directory(client: ApiClient, signal: AbortSignal, command?: Command) {
  return (await client.call(endpoint, command, signal)).data;
}

export async function listen(client: ApiClient, signal: AbortSignal, invalidate: () => void) {
  if (!client.request) return;
  const response = await client.request({ path: path + '/events', method: 'GET', headers: { accept: 'text/event-stream' } }, signal);
  if (!response.ok || !response.body) throw new Error('无法连接配置通知');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      const frames = (pending + value).split(/\r?\n\r?\n/);
      pending = frames.pop() ?? '';
      if (frames.some(frame => /^data:/m.test(frame))) invalidate();
    }
  } finally { await reader.cancel(); }
}

export function sourceUrl(raw: string) {
  const url = new URL(raw.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new Error('请填写不含凭据、查询参数和片段的 HTTP(S) 市场地址');
  return url.href.replace(/\/+$/, '');
}
