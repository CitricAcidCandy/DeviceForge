import type { HostContext, PluginDirectoryAccess, RevealResult, WebPluginRuntimeInfo } from '../plugin-sdk/index.ts';
import { scopeApplication } from './application-scope.ts';
import { createNavigation } from './navigation.ts';
import { createGlobalInput } from './global-input.ts';
import { createPluginDirectory } from './plugin-directory.ts';

export function createApplicationAccess(controller: object, readRuntime: () => readonly WebPluginRuntimeInfo[],
  owner: Parameters<typeof createNavigation>[1], platform: (id: string) => boolean) {
  const navigation = createNavigation(controller, owner, platform);
  const input = typeof document !== 'undefined' && typeof document.addEventListener === 'function'
    ? createGlobalInput(document) : null;
  const reports = new Map<string, () => { last_reveal: RevealResult | null }>();
  function attach(id: string, context: HostContext): HostContext {
    const directory = createPluginDirectory(context, readRuntime, navigation.isAlias, navigation.controls);
    let last: RevealResult | null = null;
    const create = scopeApplication((signal, track) => {
      const plugins: PluginDirectoryAccess = {
        version: 1,
        async list() {
          signal.throwIfAborted();
          const result = await directory.plugins.list();
          signal.throwIfAborted();
          return result;
        },
        subscribe(listener) {
          signal.throwIfAborted();
          return track(directory.plugins.subscribe(() => { if (!signal.aborted) listener(); }));
        },
      };
      return {
        ...input?.forPlugin(id, signal),
        plugins,
        navigation: navigation.access(id, signal, track, directory, result => {
          last = result;
        }),
      };
    });
    const access = create(context.signal, context.onDispose);
    reports.set(id, () => ({
      shortcuts: access.shortcuts?.version ?? 0, overlays: access.overlays?.version ?? 0,
      plugins: access.plugins?.version ?? 0, navigation: access.navigation?.version ?? 0,
      controls: typeof access.navigation?.registerControl === 'function' ? 1 : 0,
      shortcut_status: access.shortcuts?.list() ?? [], last_reveal: last ? { ...last } : null,
    }));
    context.onDispose(() => { reports.delete(id); });
    return Object.freeze({ ...context, ...access });
  }
  return { attach, diagnostics: (id: string) => reports.get(id)?.() ?? null,
    dispose() { navigation.dispose(); reports.clear(); return input?.dispose(); } };
}
