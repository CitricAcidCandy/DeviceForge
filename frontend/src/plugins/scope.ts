import { HostError } from '../plugin-sdk/index.ts';
import type { Dispose, ExtensionAccess, HostContext, HostResult } from '../plugin-sdk/index.ts';
import { scopedDeviceAccess } from './device-access.ts';
import { childApplicationAccess, surfaceScopes } from './application-scope.ts';
import { scopedArtifactAccess } from './artifact-access.ts';
import { scopedTaskHistoryAccess } from './task-history-access.ts';
import { scopedThemeAccess } from './theme-access.ts';
import { scopedDebugAccess } from './debugger/index.ts';
import { scopedPointAccess } from './points/index.ts';
import { scopedWorkspaceAccess } from './workspace/index.ts';
import { scopedTransportAccess } from './transport-access.ts';
import { scopedDataAccess } from './data-sources/index.ts';
import { scopedCleanupRegistration } from './cleanup-access.ts';

export interface PluginScope {
  readonly context: HostContext;
  readonly close: () => void;
  readonly dispose: () => Promise<void>;
  readonly track: (dispose: Dispose) => Dispose;
}
export function createPluginScope(host: HostContext): PluginScope {
  const controller = new AbortController();
  const resources: Dispose[] = [];
  const pending = new Set<Promise<void>>();
  const failures: unknown[] = [];
  let closed = false;
  function track(dispose: Dispose): Dispose {
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const position = resources.indexOf(release);
      if (position >= 0) resources.splice(position, 1);
      try {
        // 立即调用同步释放逻辑，异步部分汇总到 drain。
        const task = Promise.resolve(dispose()).catch((error: unknown) => {
          failures.push(error);
        });
        pending.add(task);
        void task.then(() => {
          pending.delete(task);
        });
        return task;
      } catch (error) {
        failures.push(error);
      }
    };
    if (closed) release();
    else resources.push(release);
    return release;
  }
  function close() {
    if (closed) return;
    closed = true;
    controller.abort();
    for (const release of resources.splice(0).reverse()) {
      try {
        release();
      } catch (error) {
        failures.push(error);
      }
    }
  }
  async function dispose() {
    close();
    while (pending.size) await Promise.all([...pending]);
    if (failures.length) throw new AggregateError([...failures], '插件资源释放失败');
  }
  const parentAbort = () => close();
  if (host.signal.aborted) close();
  else {
    host.signal.addEventListener('abort', parentAbort, { once: true });
    track(() => host.signal.removeEventListener('abort', parentAbort));
  }
  function scopedSignal(signal?: AbortSignal) {
    return signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
  }
  function current(logId: string | null = null) {
    if (closed) throw new HostError('cancelled', 'plugin_unloaded', '插件代际或面板已撤销', logId);
  }
  async function call<T>(
    request: (signal: AbortSignal) => Promise<HostResult<T>>,
    signal: AbortSignal,
  ): Promise<HostResult<T>> {
    current();
    const combined = AbortSignal.any([signal, controller.signal]);
    if (combined.aborted) throw new HostError('cancelled', 'cancelled', '等待已取消');
    const result = await request(combined);
    current(result.logId);
    if (combined.aborted)
      throw new HostError('cancelled', 'stale_result', '晚到结果已撤销', result.logId);
    return result;
  }
  const upstream = host.extensions;
  const surfaces = upstream?.surfaces && surfaceScopes.get(upstream.surfaces)?.(controller.signal, track);
  const extensions: ExtensionAccess | undefined = upstream
    ? Object.freeze<ExtensionAccess>({
        ...(surfaces ? { surfaces } : {}),
        ...(upstream.points ? { points: scopedPointAccess(upstream.points, controller.signal, track) } : {}),
        catalog: () => {
          current();
          return upstream.catalog();
        },
        executeCommand: (id, input, signal) =>
          call((current) => upstream.executeCommand(id, input, current), signal),
        callService: (id, version, input, signal) =>
          call((current) => upstream.callService(id, version, input, current), signal),
        subscribeEvent: (name, listener) => {
          current();
          return track(
            upstream.subscribeEvent(name, (event) => {
              if (!closed) listener(event);
            }),
          );
        },
        emitEvent: (name, data) => {
          current();
          upstream.emitEvent(name, data);
        },
        getState: (key) => {
          current();
          return upstream.getState(key);
        },
        setState: (key, value) => {
          current();
          upstream.setState(key, value);
        },
        subscribeState: (key, listener) => {
          current();
          return track(
            upstream.subscribeState(key, (value) => {
              if (!closed) listener(value);
            }),
          );
        },
        ...(upstream.register
          ? {
              register: (value: Parameters<NonNullable<ExtensionAccess['register']>>[0]) => {
                current();
                const register = upstream.register;
                if (!register) throw new Error('动态注册入口已撤销');
                return track(register(value));
              },
            }
          : {}),
      })
    : undefined;
  const devices = scopedDeviceAccess(host.devices, call, current, controller.signal, track);
  const artifacts = scopedArtifactAccess(host.artifacts, call);
  const taskHistory = scopedTaskHistoryAccess(host.taskHistory, call, current, controller.signal, track);
  const themes = scopedThemeAccess(host.themes, current, controller.signal, track);
  const debug = scopedDebugAccess(host.debug, controller.signal, track);
  const ui = scopedWorkspaceAccess(host.ui, controller.signal, track);
  const transport = scopedTransportAccess(host.transport, controller.signal, track);
  const data = scopedDataAccess(host.data, controller.signal, track);
  const onCleanup = scopedCleanupRegistration(host.onCleanup, controller.signal, track);
  const context = Object.freeze<HostContext>({
    ...childApplicationAccess(host, controller.signal, track),
    apiVersion: 2,
    signal: controller.signal,
    listOperations: (signal) => call((current) => host.listOperations(current), signal),
    submit: (operation, input, signal) =>
      call((current) => host.submit(operation, input, current), signal),
    getJob: (id, signal) => call((current) => host.getJob(id, current), signal),
    cancelJob: (id, signal) => call((current) => host.cancelJob(id, current), signal),
    subscribeOperations(listener) {
      current();
      return track(
        host.subscribeOperations((operations) => {
          if (!closed) listener(operations);
        }),
      );
    },
    onDispose: track,
    ...(onCleanup ? { onCleanup } : {}),
    ...(host.services ? { services: {
      catalog: () => { current(); return host.services!.catalog(); },
      ...(host.services.server ? { server: {
        list: (signal: AbortSignal) => call((combined) => host.services!.server!.list(combined), signal),
        submit: (ref, input, signal, generation) => call((combined) => host.services!.server!.submit(ref, input, combined, generation), signal),
      } satisfies NonNullable<NonNullable<HostContext['services']>['server']> } : {}),
      call: (ref, input, signal) => call((combined) => host.services!.call(ref, input, combined), signal),
      callTyped: (ref, input, signal) => call((combined) => host.services!.callTyped(ref, input, combined), signal),
      diagnostics: () => { current(); return host.services!.diagnostics(); },
      whenAvailable: (featureId, required, setup) => {
        current();
        return track(host.services!.whenAvailable(featureId, required, async (feature) => {
          const child = createPluginScope({ ...feature, signal: AbortSignal.any([feature.signal, controller.signal]) });
          const releaseChild = track(() => child.dispose());
          feature.onDispose(releaseChild);
          const release = await setup(child.context);
          if (typeof release === 'function') child.track(release);
          return releaseChild;
        }));
      },
    } satisfies NonNullable<HostContext['services']> } : {}),
    ...(extensions ? { extensions } : {}),
    ...(devices ? { devices } : {}),
    ...(artifacts ? { artifacts } : {}),
    ...(taskHistory ? { taskHistory } : {}),
    ...(themes ? { themes } : {}),
    ...(debug ? { debug } : {}),
    ...(ui ? { ui } : {}),
    ...(transport ? { transport } : {}),
    ...(data ? { data } : {}),
    ...(host.sharedConfigs ? { sharedConfigs: {
      get(id) { current(); return host.sharedConfigs!.get(id); },
      getSnapshot(id) { current(); return host.sharedConfigs!.getSnapshot(id); },
      list() { current(); return host.sharedConfigs!.list(); },
      status() { current(); return host.sharedConfigs!.status(); },
      diagnostics() { current(); return host.sharedConfigs!.diagnostics(); },
      subscribe(id, listener) {
        current();
        return track(host.sharedConfigs!.subscribe(id, (value, snapshot) => { if (!closed) listener(value, snapshot); }));
      },
      subscribeAll(listener) {
        current();
        return track(host.sharedConfigs!.subscribeAll(items => { if (!closed) listener(items); }));
      },
      refresh(id, options) {
        current();
        return host.sharedConfigs!.refresh(id, { ...options, signal: scopedSignal(options?.signal) });
      },
      setPersonalOverride(id, value, signal) {
        current();
        return host.sharedConfigs!.setPersonalOverride(id, value, scopedSignal(signal));
      },
      clearPersonalOverride(id, signal) {
        current();
        return host.sharedConfigs!.clearPersonalOverride(id, scopedSignal(signal));
      },
      setWorkspaceOverride(id, value, signal) {
        current();
        return host.sharedConfigs!.setWorkspaceOverride(id, value, scopedSignal(signal));
      },
      setRuntimeOverride(id, value, signal) {
        current();
        return host.sharedConfigs!.setRuntimeOverride(id, value, scopedSignal(signal));
      },
      catalog(options) {
        current();
        return host.sharedConfigs!.catalog({ ...options, signal: scopedSignal(options?.signal) });
      },
      history(id, options) {
        current();
        return host.sharedConfigs!.history(id, { ...options, signal: scopedSignal(options?.signal) });
      },
      fetchVersion(id, version, options) {
        current();
        return host.sharedConfigs!.fetchVersion(id, version, { ...options, signal: scopedSignal(options?.signal) });
      },
      publish(input, signal) {
        current();
        return host.sharedConfigs!.publish(input, scopedSignal(signal));
      },
      registerEditor(id, editor) { current(); return track(host.sharedConfigs!.registerEditor(id, editor)); },
    } } : {}),
    ...(host.configuration ? { configuration: {
      get() { current(); const configuration = host.configuration; if (!configuration) throw new Error('插件配置入口已撤销'); return configuration.get(); },
      subscribe(listener) {
        current();
        const configuration = host.configuration; if (!configuration) throw new Error('插件配置入口已撤销');
        return track(configuration.subscribe((values) => { if (!closed) listener(values); }));
      },
    } } : {}),
  });
  return { context, close, dispose, track };
}
