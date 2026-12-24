import type { ControlRegistration, Dispose } from '../plugin-sdk/index.ts';
import { display } from './plugin-directory-inventory.ts';

export function controlId(id: string) {
  if (typeof id !== 'string' || !id.trim() || id.length > 200) throw new Error('控件 ID 无效');
  return 'control:' + encodeURIComponent(id);
}

export type Control = ControlRegistration & {
  pluginId: string; locationId: string; generation: number; signal: AbortSignal;
};
export function createControlRegistry() {
  const entries = new Set<Control>();
  const listeners = new Set<() => void>();
  function notify() { for (const listener of listeners) listener(); }
  function strings(input?: readonly string[]) {
    return Object.freeze((input ?? []).map(display).filter(Boolean));
  }
  return {
    entries,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    register(pluginId: string, generation: number, signal: AbortSignal, track: (fn: Dispose) => Dispose,
      input: ControlRegistration) {
      signal.throwIfAborted();
      const locationId = controlId(input.id);
      const title = display(input.title), type = display(input.type);
      if (!title || !type) throw new Error('需要控件名称和类型');
      if ([...entries].some(item => item.pluginId === pluginId && item.locationId === locationId && !item.signal.aborted))
        throw new Error('重复控件 ID: ' + input.id);
      const lifetime = new AbortController();
      const entry: Control = {
        ...input, pluginId, locationId, generation, title, type, signal: AbortSignal.any([signal, lifetime.signal]),
        keywords: strings(input.keywords), path: strings(input.path), requirements: strings(input.requirements),
      };
      entries.add(entry);
      const dispose = track(() => {
        lifetime.abort();
        if (entries.delete(entry)) notify();
      });
      notify();
      return { locationId, dispose };
    },
    clear() { entries.clear(); listeners.clear(); },
  };
}
