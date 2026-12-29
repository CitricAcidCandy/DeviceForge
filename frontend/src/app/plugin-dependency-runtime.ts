import type { ExtensionRegistry } from '../plugins/extensions/registry.ts';
import type { ApiClient, Endpoint } from '../services/api/index.ts';

interface RuntimeEntry {
  id: string;
  version: string;
  extension_points: string[];
}

const runtime: Endpoint<{ session: string; plugins: RuntimeEntry[] }, true> = {
  request: body => ({ path: '/api/v2/plugin-dependencies/runtime', method: 'POST',
    contentType: 'application/json', body: JSON.stringify(body) }),
  decode: (data): data is true => data === true,
};

type PluginState = { id: string; version: string | null; state: string; generation: number };

export function activeDependencies(plugins: readonly PluginState[], points: ReturnType<ExtensionRegistry['points']['catalog']>) {
  return plugins.flatMap(({ id, version, state, generation }) => state !== 'loaded' || !version ? [] : [{
    id, version,
    extension_points: points.definitions.filter(item =>
      item.provider.pluginId === id && item.provider.generation === generation)
      .map(item => `${item.id}@${item.version}`),
  }]);
}

// 同一窗口串行发送，避免晚到的上一代快照覆盖刚卸载的状态。离线时让租约过期。
export function reportDependencyRuntime(client: ApiClient, extensions: ExtensionRegistry,
  snapshot: () => readonly PluginState[], lifetime: AbortSignal,
  points?: { subscribe(listener: () => void): () => void }) {
  // 局域网 HTTP 页面可能没有 randomUUID；会话标识不能依赖安全上下文。
  const session = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  let busy = false, dirty = false;
  async function send() {
    if (lifetime.aborted) return;
    if (busy) { dirty = true; return; }
    busy = true;
    try {
      const plugins = activeDependencies(snapshot(), extensions.points.catalog());
      await client.call(runtime, { session, plugins }, AbortSignal.any([lifetime, AbortSignal.timeout(10000)]));
    } catch { /* 兼容未提供租约接口的旧宿主；下次心跳重试。 */ }
    finally {
      busy = false;
      if (dirty) { dirty = false; notify(); }
    }
  }
  let timer: ReturnType<typeof setTimeout>;
  function notify() {
    clearTimeout(timer);
    if (!lifetime.aborted) timer = setTimeout(() => { void send(); }, 20);
  }
  const interval = setInterval(() => { void send(); }, 15000);
  const unsubscribe = points?.subscribe(notify) ?? extensions.subscribe(notify);
  lifetime.addEventListener('abort', () => {
    clearInterval(interval);
    clearTimeout(timer);
    unsubscribe();
  }, { once: true });
  notify();
  return notify;
}
