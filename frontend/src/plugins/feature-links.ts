import type { NavigationAccess, PluginDirectoryAccess, RevealRequest, RevealResult } from '../plugin-sdk/index.ts';

// A link contains the public provider identity and its opaque location only.
// It is not a capability: always resolve again against the current directory.
const prefix = 'deviceforge://feature/v1/';
const valid = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= limit && !/[\p{Cc}\p{Cf}]/u.test(value);

function encode(pluginId: string, locationId: string) {
  const bytes = new TextEncoder().encode(JSON.stringify([pluginId, locationId]));
  return prefix + btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function parseFeatureLink(url: string) {
  if (typeof url !== 'string' || url.length > 4096 || !url.startsWith(prefix)) return;
  const payload = url.slice(prefix.length);
  if (!/^[\w-]+$/.test(payload)) return;
  try {
    const raw = atob(payload.replaceAll('-', '+').replaceAll('_', '/'));
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(raw, c => c.charCodeAt(0))));
    if (!Array.isArray(data) || data.length !== 2) return;
    const [pluginId, locationId] = data;
    if (valid(pluginId, 180) && valid(locationId, 1024) && encode(pluginId, locationId) === url)
      return { pluginId, locationId };
  } catch { /* malformed links never reach navigation */ }
}

type Options = Pick<RevealRequest, 'highlight' | 'animation' | 'signal'>;
export function linkedNavigation(nav: NavigationAccess, plugins: PluginDirectoryAccess, signal: AbortSignal): NavigationAccess {
  return { ...nav, featureLinks: 1,
    async createLink(target: { pluginId: string; locationId: string }) {
      signal.throwIfAborted();
      const { pluginId, locationId } = target;
      if (!valid(pluginId, 180) || !valid(locationId, 1024)) return null;
      const plugin = (await plugins.list()).find(p => p.pluginId === pluginId);
      if (!plugin?.locations.some(l => l.locationId === locationId)) return null;
      const url = encode(pluginId, locationId);
      return url.length <= 4096 ? url : null;
    },
    async revealLink(url: string, options: Options = {}): Promise<RevealResult> {
      const target = parseFeatureLink(url);
      if (!target) return { ok: false, code: 'invalid_link' };
      if (signal.aborted || options.signal?.aborted) return { ok: false, code: 'cancelled' };
      // Never spread caller options over the decoded target, even for untyped callers.
      return nav.reveal({ ...target, highlight: options.highlight !== false,
        animation: options.animation ?? 'pulse', ...(options.signal && { signal: options.signal }) });
    },
  };
}
