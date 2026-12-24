import { useEffect, useState } from 'react';
import type { HostContext } from '@deviceforge/plugin-sdk';
import { deviceIdentity } from './contracts.ts';

export const DOCK_ACTIONS = { id: 'deviceforge_device_views.dock-actions', version: '1' } as const;
export interface DockContribution {
  id: string;
  label: string;
  icon: string;
  run: () => Promise<void>;
}

export function useDockActions(context: HostContext, screenInstanceId: string, identity: string,
  lifetime: AbortSignal, active: boolean) {
  const points = context.extensions?.points;
  const [items, setItems] = useState<DockContribution[]>([]);
  useEffect(() => {
    if (!points || !active || !identity || lifetime.aborted) { setItems([]); return; }
    const scope = new AbortController();
    const signal = AbortSignal.any([scope.signal, lifetime, context.signal]);
    const sync = () => {
      if (signal.aborted) return;
      const entries = points.list(DOCK_ACTIONS);
      const actions: DockContribution[] = [];
      for (const entry of entries) {
        const { data, payload, provider, id } = entry;
        if (entry.state !== 'active' || entry.mode !== 'append' || typeof payload !== 'function' ||
            !data || typeof data !== 'object' || Array.isArray(data) || typeof data.title !== 'string' ||
            !data.title.trim() || data.title.length > 40) continue;
        actions.push({
          id: 'plugin:' + id, label: data.title.trim(), icon: typeof data.icon === 'string' ? data.icon : '',
          async run() {
            signal.throwIfAborted();
            const reference = context.devices?.snapshot().selection;
            if (!reference || deviceIdentity(reference) !== identity) throw new Error('投屏设备已变化');
            const current = points.list(DOCK_ACTIONS).find(item => item.id === id && item.state === 'active');
            if (!current || current.provider.generation !== provider.generation || current.payload !== payload)
              throw new Error('快捷操作已失效');
            await payload({ screenInstanceId, reference: { ...reference }, signal });
          },
        });
      }
      setItems(actions);
    };
    const release = points.subscribe(sync);
    sync();
    return () => { scope.abort(); void release(); };
  }, [active, context, identity, lifetime, points, screenInstanceId]);
  return active ? items : [];
}
