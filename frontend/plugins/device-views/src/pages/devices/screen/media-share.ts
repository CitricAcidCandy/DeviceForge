import type { DeviceRef } from '@deviceforge/plugin-sdk';

export interface MediaShareInfo {
  readonly reference?: DeviceRef;
  readonly source?: string;
  readonly deviceId: string;
  readonly control: boolean;
}

export function resolveMediaShareControl(requested: boolean, inherited: boolean | null): boolean {
  return requested && inherited !== false;
}

export function isLocalShareHost(host: string) {
  return host === 'localhost' || host === '[::1]' || host.startsWith('127.');
}

export function shareOrigins(value: unknown, current: URL): string[] {
  if (!isLocalShareHost(current.hostname)) return [current.origin];
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !URL.canParse(item)) continue;
    const url = new URL(item);
    if (url.origin !== item || url.protocol !== current.protocol || url.port !== current.port ||
        isLocalShareHost(url.hostname) || url.hostname === '0.0.0.0' || url.hostname === '[::]') continue;
    result.push(url.origin);
  }
  // 多网卡时优先常见的局域网地址，仍允许用户选择实际可达的网卡。
  const score = (url: string) => url.includes('://192.168.') ? 0 : url.includes('://10.') ? 1 : 2;
  return result.sort((a, b) => score(a) - score(b));
}

const deviceIdPattern = /^[A-Za-z0-9._:][A-Za-z0-9._:-]*$/;

export function parseMediaShare(hash: string): MediaShareInfo | null {
  const value = hash.replace(/^#\/?/, '');
  const separator = value.indexOf('?');
  if (separator < 0 || value.slice(0, separator) !== 'devices') return null;
  const query = new URLSearchParams(value.slice(separator + 1));
  const deviceId = query.get('share_device');
  const control = query.get('share_control');
  if (!deviceId || !deviceIdPattern.test(deviceId) || (control !== '0' && control !== '1')) return null;
  const source = query.get('share_source');
  const providerId = query.get('share_provider'), generation = query.get('share_generation');
  if (source !== null && !deviceIdPattern.test(source)) return null;
  if ((providerId !== null || generation !== null) && (!providerId || !generation || !source)) return null;
  const reference = providerId && generation ? { providerId, generation, localId: deviceId } : undefined;
  return Object.freeze({ deviceId, control: control === '1', ...(source && { source }), ...(reference && { reference }) });
}

export function createMediaShareUrl(info: MediaShareInfo, origin = window.location.origin): string {
  if (!deviceIdPattern.test(info.deviceId)) throw new Error('分享设备标识无效');
  const ref = info.reference;
  if (ref && (!info.source || !ref.providerId || !ref.generation || ref.localId !== info.deviceId)) throw new Error('分享设备引用无效');
  const query = new URLSearchParams({
    ...(ref ? { share_provider: ref.providerId, share_generation: ref.generation } : {}),
    share_device: info.deviceId,
    ...(info.source ? { share_source: info.source } : {}),
    share_control: info.control ? '1' : '0',
  });
  return `${origin}${window.location.pathname}#/devices?${query.toString()}`;
}
