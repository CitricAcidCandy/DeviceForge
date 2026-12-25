import type { HostContext, NavigationAccess, SurfaceAccess } from '../plugin-sdk/index.ts';

type Application = Pick<HostContext, 'shortcuts' | 'overlays' | 'plugins' | 'navigation' | 'permissions' | 'storage' | 'capabilities' | 'windows' | 'workbench'>;
type Factory = (signal: AbortSignal, track: HostContext['onDispose']) => Application;
const factories = new WeakMap<NavigationAccess, Factory>();
type SurfaceFactory = (signal: AbortSignal, track: HostContext['onDispose']) => SurfaceAccess;
export const surfaceScopes = new WeakMap<SurfaceAccess, SurfaceFactory>();

/** 面板、视图及调用子作用域不可继承父级的长期注册句柄。 */
export function scopeApplication(factory: Factory): Factory {
  const create: Factory = (signal, track) => {
    const access = factory(signal, track);
    if (access.navigation) factories.set(access.navigation, create);
    return access;
  };
  return create;
}

export function childApplicationAccess(host: HostContext, signal: AbortSignal, track: HostContext['onDispose']) {
  return host.navigation ? factories.get(host.navigation)?.(signal, track) : undefined;
}
