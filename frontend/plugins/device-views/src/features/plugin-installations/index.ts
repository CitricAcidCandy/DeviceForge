import type { PluginTransport } from '@deviceforge/plugin-sdk';
import { isRecord } from '@deviceforge/business-kit/api';
export interface PluginInstallation {
  id: string; status: string; enabled: boolean; failure?: { phase: string } | null;
}
export { installationRequiresRecovery } from './recovery.ts';

export function installationSource(transport: PluginTransport) {
  type State = { pending: boolean; result: { data: PluginInstallation[] } | null };
  let state: State = { pending: false, result: null };
  const listeners = new Set<(state: State) => void>();
  function publish(value: State) {
    state = value;
    for (const notify of listeners) notify(state);
  }
  let revision = 0;
  return {
    snapshot: () => state,
    subscribe(fn: (value: State) => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    async refresh(signal: AbortSignal) {
      const current = ++revision;
      publish({ ...state, pending: true });
      try {
        const { data } = await transport.request({ path: '/api/v2/plugin-installations' }, signal);
        signal.throwIfAborted();
        if (!Array.isArray(data)) throw new Error('插件安装目录响应无效');
        const items = data.map(item => {
          if (!isRecord(item) || typeof item.id !== 'string' || typeof item.status !== 'string' || typeof item.enabled !== 'boolean')
            throw new Error('插件身份或状态无效');
          const failure = isRecord(item.failure) && typeof item.failure.phase === 'string' ? { phase: item.failure.phase } : null;
          return { id: item.id, enabled: item.enabled, status: item.status, failure };
        });
        if (current === revision) publish({ pending: false, result: { data: items } });
      } finally { if (current === revision && state.pending) publish({ ...state, pending: false }); }
    },
  };
}
