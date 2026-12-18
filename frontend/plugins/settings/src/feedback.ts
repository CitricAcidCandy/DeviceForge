import type { HostContext, JsonValue } from '@deviceforge/plugin-sdk';

export const SETTINGS_MESSAGE_SERVICE = { id: 'host.message', version: '1' };
export interface SettingsMessage {
  readonly level: 'success' | 'info' | 'warning' | 'error';
  readonly title: string;
  readonly description?: string;
  readonly logId?: string | null;
}
export async function sendSettingsMessage(context: HostContext | null | undefined, value: SettingsMessage): Promise<boolean> {
  if (!context?.services || context.signal.aborted) return false;
  const input: JsonValue = { action: 'publish', level: value.level, title: value.title.slice(0, 160),
    ...(value.description ? { description: value.description.slice(0, 2000) } : {}),
    ...(value.logId ? { logId: value.logId.slice(0, 256) } : {}),
  };
  try { await context.services.call(SETTINGS_MESSAGE_SERVICE, input, context.signal); return true; }
  catch { return false; }
}
export function settingsErrorText(value: unknown): string {
  return (value instanceof Error ? value.message : '操作未完成，请查询实际状态')
    .replace(/\bBearer\s+[^\s,;，；]+/giu, 'Bearer [已隐藏]')
    .replace(/\b(token|api[_-]?key|password|secret|authorization)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;，；]+)/giu, '$1=[已隐藏]')
    .replace(/\bhttps?:\/\/[^\s<>"'，；]+/giu, '[地址已隐藏]')
    .replace(/\b[A-Za-z]:[\\/][^\s<>"'，；]+/gu, '[路径已隐藏]')
    .replace(/(^|[\s("'=:：,;，；])\/[^\s,;，；<>"']+/gu, '$1[路径已隐藏]');
}
