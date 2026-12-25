import type { ControlRegistration, Dispose, NavigationAccess } from '../plugin-sdk/index.ts';
import { display } from './plugin-directory-inventory.ts';
import { createFunctionIndex } from './function-index.ts';
import { rememberPanels } from './container-presentation.ts';

export function controlId(id: string) {
  if (typeof id !== 'string' || !id.trim() || id.length > 200) throw new Error('控件 ID 无效');
  return 'control:' + encodeURIComponent(id);
}

export type Control = ControlRegistration & {
  pluginId: string; locationId: string; generation: number; signal: AbortSignal;
};
type FeatureInput = Parameters<NonNullable<NavigationAccess['registerFeature']>>[0];
export type Feature = FeatureInput & {
  pluginId: string; generation: number; signal: AbortSignal;
  source?: 'point' | 'operation';
};
function identifier(value: string) {
  if (typeof value !== 'string' || !/^[\w.-]{1,200}$/.test(value)) throw new Error('无效的功能或目标 ID');
  return value;
}
export function unavailable(control: Control): string | null {
  if (control.available === false) return display(control.reason) || 'unavailable';
  if (!control.availability) return null;
  try {
    const state = control.availability();
    return state.available === true ? null : display(state.reason) || 'unavailable';
  } catch { return 'unavailable'; }
}
export function createControlRegistry() {
  const entries = new Set<Control>();
  const index = createFunctionIndex(() => {
    rememberPanels(index.entries());
    notify();
  });
  const bound = new Map<HTMLElement, Set<{ pluginId: string; locationId: string }>>();
  const features = new Set<Feature>();
  const listeners = new Set<() => void>();
  function notify() { for (const listener of listeners) listener(); }
  function strings(input?: readonly string[]) {
    return Object.freeze((input ?? []).map(display).filter(Boolean));
  }
  return {
    entries, features, notify, index, bound,
    registerFeature(pluginId: string, generation: number, signal: AbortSignal, track: (fn: Dispose) => Dispose,
      input: FeatureInput) {
      signal.throwIfAborted();
      const id = identifier(input.id), title = display(input.title);
      if (!title || !Array.isArray(input.targets) || !input.targets.length || input.targets.length > 64)
        throw new Error('功能需要名称和 1 至 64 个目标');
      const seen = new Set<string>();
      const targets = Array.from(input.targets, item => {
        const target = { pluginId: identifier(item.pluginId), controlId: identifier(item.controlId) };
        const key = target.pluginId + ':' + target.controlId;
        if (seen.has(key)) throw new Error('重复功能目标');
        seen.add(key);
        return target;
      });
      if ([...features].some(f => !f.signal.aborted && f.pluginId === pluginId && f.id === id))
        throw new Error('重复功能 ID');
      const lifetime = new AbortController();
      const feature: Feature = { id, pluginId, title, generation, targets, description: display(input.description),
        keywords: strings(input.keywords), signal: AbortSignal.any([signal, lifetime.signal]) };
      features.add(feature);
      const dispose = track(() => {
        lifetime.abort();
        if (features.delete(feature)) notify();
      });
      notify();
      return dispose;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    register(pluginId: string, generation: number, signal: AbortSignal, track: (fn: Dispose) => Dispose,
      input: ControlRegistration) {
      signal.throwIfAborted();
      const locationId = controlId(input.id);
      if (input.publicAnchor === true) identifier(input.id);
      if (input.sources && (input.publicAnchor !== true || !Array.isArray(input.sources) || input.sources.length > 64))
        throw new Error('来源必须关联公开锚点，且不能超过 64 项');
      const sources = Array.from(input.sources ?? [], source => {
        if (!['operation', 'point'].includes(source.kind) || !display(source.title))
          throw new Error('锚点来源类型或名称无效');
        return { kind: source.kind, id: identifier(source.id), title: display(source.title),
          ...(source.kind === 'point' && { version: identifier(source.version ?? '') }), keywords: strings(source.keywords) };
      });
      const title = display(input.title), type = display(input.type);
      if (!title || !type) throw new Error('需要控件名称和类型');
      if ([...entries].some(item => item.pluginId === pluginId && item.locationId === locationId && !item.signal.aborted))
        throw new Error('重复控件 ID: ' + input.id);
      const lifetime = new AbortController();
      const entry: Control = {
        ...input, pluginId, locationId, generation, title, type, signal: AbortSignal.any([signal, lifetime.signal]),
        sources, keywords: strings(input.keywords), path: strings(input.path), requirements: strings(input.requirements),
      };
      entries.add(entry);
      const dispose = track(() => {
        lifetime.abort();
        if (entries.delete(entry)) notify();
      });
      notify();
      return { locationId, dispose };
    },
    clear() { entries.clear(); features.clear(); listeners.clear(); bound.clear(); index.clear(); },
  };
}
