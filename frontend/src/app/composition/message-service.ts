import { HostError } from '../../plugin-sdk/index.ts';
import type { Dispose, HostContext, JsonValue, ServiceContribution } from '../../plugin-sdk/index.ts';
import type { MessageController, MessageDetail, MessageOptions } from '../../components/Message/index.ts';
import type { ExtensionRegistry } from '../../plugins/extensions/registry.ts';

interface MessageServiceHost {
  readonly host: HostContext;
  readonly extensions: Pick<ExtensionRegistry, 'register'>;
}

function invalid(): never {
  throw new HostError('protocol', 'invalid_message_request', '消息等级、内容或参数不符合公开契约');
}

function object(value: JsonValue): Record<string, JsonValue> {
  if (value === null || Array.isArray(value) || typeof value !== 'object') return invalid();
  return value;
}

function fields(value: Record<string, JsonValue>, names: readonly string[]) {
  if (Object.keys(value).some((name) => !names.includes(name))) invalid();
}

function text(value: JsonValue | undefined, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) return invalid();
  return value;
}

function logId(value: JsonValue | undefined): string | null {
  return value === null ? null : text(value, 256);
}

function detail(value: JsonValue): MessageDetail {
  const entry = object(value);
  fields(entry, ['label', 'message', 'logId']);
  return {
    label: text(entry.label, 80), message: text(entry.message, 2000),
    ...(entry.logId === undefined ? {} : { logId: logId(entry.logId) }),
  };
}

function request(value: JsonValue): {
  readonly level: 'success' | 'info' | 'warning' | 'error';
  readonly title: string;
  readonly options: MessageOptions;
} {
  const input = object(value);
  fields(input, ['action', 'level', 'title', 'description', 'logId', 'details', 'id']);
  if (input.action !== 'publish') return invalid();
  const level = input.level;
  if (level !== 'success' && level !== 'info' && level !== 'warning' && level !== 'error') return invalid();
  if (input.details !== undefined && (!Array.isArray(input.details) || input.details.length > 8)) return invalid();
  const options: MessageOptions = {
    ...(input.id === undefined ? {} : { id: text(input.id, 160) }),
    ...(input.description === undefined ? {} : { description: text(input.description, 2000) }),
    ...(input.logId === undefined ? {} : { logId: logId(input.logId) }),
    ...(Array.isArray(input.details) ? { details: input.details.map(detail) } : {}),
  };
  return { level, title: text(input.title, 160), options };
}

export function registerMessageService(root: MessageServiceHost, messages: MessageController): Dispose {
  let released = false;
  function active(signal: AbortSignal) {
    if (released || root.host.signal.aborted || signal.aborted)
      throw new HostError('cancelled', 'message_service_revoked', '消息服务调用已撤销');
  }
  active(root.host.signal);
  const nonempty = (maximum: number) => ({ type: 'string', minLength: 1, maxLength: maximum, pattern: '\\S' });
  const identifier = { anyOf: [nonempty(256), { type: 'null' }] };
  const service: ServiceContribution = {
    id: 'host.message', version: '1',
    inputSchema: {
      type: 'object', required: ['action', 'level', 'title'], additionalProperties: false,
      properties: {
        action: { const: 'publish' }, level: { enum: ['success', 'info', 'warning', 'error'] },
        title: nonempty(160), description: nonempty(2000), logId: identifier, id: nonempty(160),
        details: { type: 'array', maxItems: 8, items: {
          type: 'object', required: ['label', 'message'], additionalProperties: false,
          properties: { label: nonempty(80), message: nonempty(2000), logId: identifier },
        } },
      },
    },
    outputSchema: {
      type: 'object', required: ['id'], additionalProperties: false,
      properties: { id: nonempty(160) },
    },
    invoke(value, _context, signal) {
      active(signal);
      const input = request(value);
      const id = messages[input.level](input.title, input.options);
      if (!id) throw new HostError('cancelled', 'message_controller_closed', '当前产品消息实例已关闭');
      return Promise.resolve({ data: { id }, logId: null });
    },
  };
  const unregister = root.extensions.register({ pluginId: 'host', generation: 0, context: root.host }, { services: [service] });
  return root.host.onDispose(() => {
    if (released) return;
    released = true;
    return unregister();
  });
}
