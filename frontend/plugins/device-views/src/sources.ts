import { DEVICE_SCREEN_SOURCES, SHARED_SCREEN_SOURCES, deviceIdentity, targetReference } from '@deviceforge/devices/model';
import type { ScreenSource, SharedScreenSource } from '@deviceforge/devices/model';
import type { HostContext } from '@deviceforge/plugin-sdk';

// 本地来源必须与完整设备引用匹配。分享链接按来源标识解析，旧链接只接受唯一显式声明兼容的适配器。
export function resolveSource(context: HostContext, identity: string, shared: boolean, requested?: string) {
  const points = context.extensions?.points;
  if (!points || context.signal.aborted || (!shared && !identity)) return null;
  let match: { source: ScreenSource | SharedScreenSource; pluginId: string } | null = null;
  for (const entry of points.list(shared ? SHARED_SCREEN_SOURCES : DEVICE_SCREEN_SOURCES)) {
    if (entry.state !== 'active' || entry.mode !== 'append') continue;
    const data = entry.data && typeof entry.data === 'object' && !Array.isArray(entry.data) ? entry.data : null;
    if (shared) {
      const sourceId = typeof data?.sourceId === 'string' ? data.sourceId : entry.provider.pluginId;
      if (requested ? requested !== sourceId && requested !== entry.provider.pluginId : data?.legacy !== true) continue;
    } else if (deviceIdentity(targetReference(entry.data)) !== identity) continue;
    const source = entry.payload as ScreenSource | SharedScreenSource | undefined;
    if (!source || typeof source !== 'object') continue;
    if ('kind' in source) {
      if (source.kind === 'media-session') {
        if (source.version !== 1 || typeof source.connect !== 'function' ||
            !source.signal || source.signal.aborted) continue;
      } else if (shared && source.kind === 'stream-viewer') {
        if (source.version !== 1 || typeof source.render !== 'function' ||
            !source.signal || source.signal.aborted) continue;
      } else continue;
    } else if (shared || typeof source.capture !== 'function') continue;
    if (match) return null;
    match = { source, pluginId: entry.provider.pluginId };
  }
  return match;
}
