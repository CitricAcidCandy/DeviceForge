import { DEVICE_SCREEN_SOURCES, SHARED_SCREEN_SOURCES, deviceIdentity, targetReference } from '@deviceforge/devices/model';
import type { ScreenSource } from '@deviceforge/devices/model';
import type { HostContext } from '@deviceforge/plugin-sdk';

// 本地来源必须与完整设备引用匹配。旧分享链接只接受一个显式声明兼容的适配器。
export function resolveSource(context: HostContext, identity: string, shared: boolean, requested?: string) {
  const points = context.extensions?.points;
  if (!points || context.signal.aborted || (!shared && !identity)) return null;
  let match: { source: ScreenSource; pluginId: string } | null = null;
  for (const entry of points.list(shared ? SHARED_SCREEN_SOURCES : DEVICE_SCREEN_SOURCES)) {
    if (entry.state !== 'active' || entry.mode !== 'append') continue;
    if (shared) {
      const data = entry.data;
      if (requested ? requested !== entry.provider.pluginId : !data || typeof data !== 'object' || Array.isArray(data) || data.legacy !== true) continue;
    } else if (deviceIdentity(targetReference(entry.data)) !== identity) continue;
    const source = entry.payload as ScreenSource | undefined;
    if (!source || typeof source !== 'object') continue;
    if ('kind' in source) {
      if (source.kind !== 'media-session' || source.version !== 1 || typeof source.connect !== 'function' ||
          !source.signal || source.signal.aborted) continue;
    } else if (shared || typeof source.capture !== 'function') continue;
    if (match) return null;
    match = { source, pluginId: entry.provider.pluginId };
  }
  return match;
}
