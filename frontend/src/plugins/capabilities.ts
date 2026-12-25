import { HostError, type CapabilityAccess, type CapabilityInfo, type Dispose, type HostContext, type ServiceAccess } from '../plugin-sdk/index.ts';

// Capability aliases never bypass the existing schema checks, deadlines and recursion guard.
const frames = new WeakMap<CapabilityAccess, (services: ServiceAccess, signal: AbortSignal) => CapabilityAccess>();
export function invocationCapabilities(context: HostContext, services: ServiceAccess, signal: AbortSignal) {
  const bind = context.capabilities && frames.get(context.capabilities);
  return bind ? { capabilities: bind(services, signal) } : {};
}
function fail(code: string): never { throw new HostError('protocol', code, `插件能力：${code}`); }
const validVersion = (n: number) => Number.isSafeInteger(n) && n > 0;
export function createCapabilityDirectory() {
  let serial = 0;
  const records = new Map<string, { id: string; version: number; providerId: string; lifetime: AbortSignal }>();
  return function scope(providerId: string, context: HostContext, signal: AbortSignal, track: (fn: Dispose) => Dispose) {
    const available = context.extensions?.register;
    if (!available || !context.services) return {};
    const register = available;
    function bind(services: ServiceAccess, lifetime: AbortSignal): CapabilityAccess {
      function entries(id?: string) {
        lifetime.throwIfAborted();
        return services.catalog().flatMap(item => {
          const record = records.get(item.service.id);
          if (!record || record.lifetime.aborted || !item.available || item.provider.id !== record.providerId ||
              (id !== undefined && id !== record.id)) return [];
          const info: CapabilityInfo = Object.freeze({ id: record.id, version: record.version,
            providerId: record.providerId, generation: item.provider.generation });
          return [{ info, service: item.service, record }];
        }).sort((a,b) => b.info.version - a.info.version || a.info.providerId.localeCompare(b.info.providerId));
      }
      const api: CapabilityAccess = {
        version: 1,
        provide(definition) {
          lifetime.throwIfAborted();
          const { id, version, invoke, inputSchema, outputSchema } = definition;
          if (typeof id !== 'string' || !/^[a-z][a-z0-9._-]{0,127}$/.test(id) || !validVersion(version) || typeof invoke !== 'function') fail('invalid_capability');
          const mine = [...records.values()].filter(r => r.providerId === providerId);
          if (mine.length >= 128) fail('limit_exceeded');
          if (mine.some(r => r.id === id && r.version === version)) fail('duplicate_capability');
          const key = `${providerId}.capability.${++serial}`;
          const release = register({ services: [{ id: key, version: String(version),
            ...(inputSchema !== undefined && { inputSchema }), ...(outputSchema !== undefined && { outputSchema }),
            async invoke(input, host, caller) {
              lifetime.throwIfAborted();
              const data = await invoke(structuredClone(input), host, caller);
              return { data, logId: null };
            } }] });
          records.set(key, { id, version, providerId, lifetime });
          let stop: Dispose = () => {};
          stop = track(() => { records.delete(key); lifetime.removeEventListener('abort', stop); return release(); });
          if (lifetime.aborted) void stop(); else lifetime.addEventListener('abort', stop, { once: true });
          return stop;
        },
        list(id) { return entries(id).map(e => e.info); },
        resolve(id, options = {}) {
          const { version, minVersion = 1, maxVersion = Number.MAX_SAFE_INTEGER, providerId: desired } = options;
          if (typeof id !== 'string' || !id || !validVersion(minVersion) || !validVersion(maxVersion) || minVersion > maxVersion ||
              (version !== undefined && !validVersion(version))) fail('invalid_capability');
          const choices = entries(id).filter(({info: i}) => (desired === undefined || i.providerId === desired) &&
            (version === undefined || i.version === version) && i.version >= minVersion && i.version <= maxVersion);
          const first = choices[0];
          if (!first) return undefined;
          if (choices[1]?.info.version === first.info.version) fail('multiple_providers');
          const { info, service, record } = first;
          return Object.freeze({ ...info, async invoke(input: import('../plugin-sdk/index.ts').JsonValue, caller?: AbortSignal) {
            lifetime.throwIfAborted();
            if (records.get(service.id) !== record || record.lifetime.aborted) fail('capability_revoked');
            const combined = caller ? AbortSignal.any([caller, lifetime]) : lifetime;
            const result = await services.call(service, input, combined);
            combined.throwIfAborted();
            if (records.get(service.id) !== record) fail('capability_revoked');
            return structuredClone(result.data);
          } });
        },
      };
      frames.set(api, bind);
      return Object.freeze(api);
    }
    return { capabilities: bind(context.services, signal) };
  };
}
