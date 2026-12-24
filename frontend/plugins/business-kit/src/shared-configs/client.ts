import type {
  SharedConfigCatalogEntry, SharedConfigCatalogResult, SharedConfigConflictDetail, SharedConfigErrorCode,
  SharedConfigPublishInput, SharedConfigState, SharedConfigVersionContent, SharedConfigAction, JsonValue,
} from './types.ts';
export type * from './types.ts';
export { sourceUrl } from './model.ts';

interface ApiClient {
  request?(spec: {path: string; method: 'GET' | 'POST'; body?: string; headers?: Record<string,string>;
    contentType?: string; keepalive?: boolean}, signal: AbortSignal): Promise<Response>;
}
const path = '/api/v2/shared-configs';
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
// Response.json() has already parsed all nested values.
function isJsonValue(value: unknown): value is JsonValue {
  return value !== undefined;
}
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}
export class SharedConfigError extends Error {
  readonly code: SharedConfigErrorCode;
  readonly conflict?: SharedConfigConflictDetail;
  readonly details: unknown;
  constructor(code: SharedConfigErrorCode, message: string, details?: unknown) {
    super(message);
    this.code = code;
    this.details = details;
    if (code === 'conflict') {
      const data = isRecord(details) ? details : {};
      this.conflict = {
        ...(isEntry(data.entry) ? { entry: data.entry } : {}),
        ...(isJsonValue(data.content) ? { content: data.content } : {}),
      };
    }
  }
}

function errorCode(code: unknown, status: number): SharedConfigErrorCode {
  switch (code) {
    case 'not_subscribed': case 'unauthorized': case 'forbidden': case 'conflict':
    case 'invalid': case 'payload_too_large': case 'unavailable': case 'cancelled': return code;
    case 'override_forbidden': case 'server_declaration': return 'forbidden';
    case 'too_large': return 'payload_too_large';
  }
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 409) return 'conflict';
  if (status === 413) return 'payload_too_large';
  if (status >= 500) return 'unavailable';
  return status >= 400 && status < 500 ? 'invalid' : 'unknown';
}

async function send(client: ApiClient, signal: AbortSignal, command?: object): Promise<unknown> {
  if (!client.request) throw new SharedConfigError('unavailable', '当前连接不支持共享配置');
  try {
    signal.throwIfAborted();
    const response = await abortable(client.request(command ? {
      path, method: 'POST', contentType: 'application/json', body: JSON.stringify(command),
      ...('action' in command && command.action === 'unregister' ? { keepalive: true } : {}),
    } : { path, method: 'GET' }, signal), signal);
    const body: unknown = await abortable(response.json().catch(() => undefined), signal);
    const error = isRecord(body) && isRecord(body.error) ? body.error : undefined;
    if (!response.ok || error) {
      const info = error ?? (isRecord(body) ? body : {});
      throw new SharedConfigError(errorCode(info.code, response.status),
        typeof info.message === 'string' ? info.message : '共享配置请求失败 (' + response.status + ')', info.details);
    }
    return isRecord(body) && 'data' in body ? body.data : body;
  } catch (error) {
    if (signal.aborted) throw new SharedConfigError('cancelled', '共享配置请求已取消');
    if (error instanceof SharedConfigError) throw error;
    throw new SharedConfigError('unavailable', '共享配置连接失败');
  }
}

function invalid(): never {
  throw new SharedConfigError('invalid', '共享配置响应无效');
}

export async function requestSharedConfigs(client: ApiClient, signal: AbortSignal,
  action?: SharedConfigAction): Promise<SharedConfigState> {
  const state = await send(client, signal, action);
  if (!isRecord(state) || !Array.isArray(state.items) || typeof state.auto !== 'boolean' ||
      typeof state.interval_secs !== 'number' || !Array.isArray(state.sources) ||
      !state.sources.every(source => typeof source === 'string') ||
      !state.items.every(item => isRecord(item) && typeof item.plugin === 'string' &&
        typeof item.id === 'string' && isJsonValue(item.effective))) invalid();
  return state as unknown as SharedConfigState;
}

function isEntry(value: unknown): value is SharedConfigCatalogEntry {
  return isRecord(value) && typeof value.id === 'string' && typeof value.version === 'string'
    && isRecord(value.details);
}

async function query(client: ApiClient, signal: AbortSignal, action: 'catalog' | 'history',
  id?: string, source?: string): Promise<SharedConfigCatalogResult> {
  const result = await send(client, signal, { action, id, source });
  if (!isRecord(result) || !Array.isArray(result.entries) || !result.entries.every(isEntry)
      || typeof result.total !== 'number') invalid();
  return { entries: result.entries, total: result.total };
}

export function querySharedConfigCatalog(client: ApiClient, signal: AbortSignal,
  options: { id?: string; source?: string } = {}) {
  return query(client, signal, 'catalog', options.id, options.source);
}

export function querySharedConfigHistory(client: ApiClient, signal: AbortSignal, id: string, source?: string) {
  return query(client, signal, 'history', id, source);
}

export async function fetchSharedConfigVersion(client: ApiClient, signal: AbortSignal,
  id: string, version: string, source?: string): Promise<SharedConfigVersionContent> {
  const result = await send(client, signal, { action: 'fetch_version', id, version, source });
  if (!isRecord(result) || !isEntry(result.entry) || !isJsonValue(result.content)) invalid();
  return { entry: result.entry, content: result.content };
}

export async function publishSharedConfig(client: ApiClient, signal: AbortSignal,
  input: SharedConfigPublishInput): Promise<SharedConfigCatalogEntry> {
  const result = await send(client, signal, {
    action: 'publish', source: input.source, id: input.id, token: input.token,
    expected_revision: input.expectedRevision, version: input.version, name: input.name,
    description: input.description, schema_version: input.schemaVersion, schema: input.schema,
    content: input.content, notes: input.notes, applies_to: input.appliesTo,
    content_format: input.contentFormat, visibility: input.visibility, compatible_range: input.compatibleRange,
    archived: input.archived, publisher: input.publisher,
  });
  if (!isEntry(result)) invalid();
  return result;
}

/** 同一运行实例共享一个鉴权流，建连和重连后补读，避免注册与开始监听之间漏掉变更。 */
export function watchSharedConfigs(client: ApiClient, changed: () => void) {
  let controller = new AbortController();

  let retry: ReturnType<typeof setTimeout> | undefined;
  async function connect() {
    const { signal } = controller;
    if (!client.request || signal.aborted) return;
    try {
      const response = await client.request({ path: path + '/events', method: 'GET',
        headers: { accept: 'text/event-stream' } }, signal);
      if (signal.aborted || !response.ok || !response.body) {
        await response.body?.cancel();
        return;
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = '';
      let event = '';
      try {
        changed();
        while (!signal.aborted) {
          const chunk = await abortable(reader.read(), signal);
          if (chunk.done) break;
          pending += decoder.decode(chunk.value, { stream: true });
          const lines = pending.split(/\r?\n/);
          pending = lines.pop() ?? '';
          if (pending.length > 65536) throw new Error('共享配置通知过长');
          for (const line of lines) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            if (!line) {
              if (event === 'change' && !signal.aborted) changed();
              event = '';
            }
          }
        }
      } finally {
        await reader.cancel();
        reader.releaseLock();
      }
    } catch {
      // 传输中断保留最后有效值，重连后重新读取。
    } finally {
      if (!signal.aborted) retry = setTimeout(connect, 3000);
    }
  }
  void connect();
  function online() {
    controller.abort();
    clearTimeout(retry);
    controller = new AbortController();
    void connect();
  }
  if (typeof window !== 'undefined') window.addEventListener('online', online);
  return () => {
    if (typeof window !== 'undefined') window.removeEventListener('online', online);
    controller.abort();
    clearTimeout(retry);
  };
}

export function createConfigClient(transport: ApiClient) {
  return {
    state: (signal: AbortSignal, action?: SharedConfigAction) => requestSharedConfigs(transport, signal, action),
    watch: (changed: () => void) => watchSharedConfigs(transport, changed),
    catalog: (signal: AbortSignal) => querySharedConfigCatalog(transport, signal),
    history: (signal: AbortSignal, id: string, source?: string) => querySharedConfigHistory(transport, signal, id, source),
    fetchVersion: (signal: AbortSignal, id: string, version: string, source?: string) =>
      fetchSharedConfigVersion(transport, signal, id, version, source),
    publish: (signal: AbortSignal, input: SharedConfigPublishInput) => publishSharedConfig(transport, signal, input),
  };
}
export type ConfigClient = ReturnType<typeof createConfigClient>;
