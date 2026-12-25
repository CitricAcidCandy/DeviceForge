import { createContext } from 'react';
import type { HostContext } from '@deviceforge/plugin-sdk';
import { deviceIdentity } from './contracts.ts';

export const applicationName = 'application.name';
export const packageNameOperation = 'plugin.apktool_package_names.resolve';
type Launcher = { device: string; empty: boolean; show(signal: AbortSignal): void };

export function registerLauncherName(context: HostContext) {
  const navigation = context.navigation;
  if (!navigation?.registerControl) return;
  const launchers = new Set<Launcher>();
  const selected = () => deviceIdentity(context.devices?.snapshot().selection ?? null);
  const current = () => [...launchers].find(item => item.device === selected());
  let waiting: { device: string; signal: AbortSignal } | undefined;
  function deliver() {
    const launcher = current();
    if (!waiting || !launcher || waiting.device !== launcher.device) return;
    const { signal } = waiting;
    waiting = undefined;
    if (!signal.aborted && !context.signal.aborted) launcher.show(signal);
  }
  const handle = navigation.registerControl({
    id: applicationName, title: '应用名称', type: 'text', publicAnchor: true,
    sources: [{ kind: 'operation', id: packageNameOperation, title: '应用名称解析', keywords: ['应用别名', '项目', '渠道'] }],
    keywords: ['应用抽屉'], path: ['设备', '投屏', '设备应用'],
    pageId: 'deviceforge_devices.page', requirements: ['device:selected'],
    availability() {
      if (!context.devices?.snapshot().selection) return { available: false, reason: 'missing_context' };
      // 未进入设备页或抽屉尚未读取时，保留跨页入口。
      return current()?.empty ? { available: false, reason: 'no_data' } : { available: true };
    },
    present(signal) {
      waiting = { device: selected(), signal };
      deliver();
    },
  });
  context.onDispose(handle.dispose);
  // 在外壳切页前标记定位，避免新挂载的抽屉发起预取。
  const mark = navigation.registerPresenter?.((request, signal) => {
    if (request.pluginId === 'deviceforge_device_views' && request.locationId === handle.locationId)
      waiting = { device: selected(), signal };
  });
  if (mark) context.onDispose(mark);
  context.onDispose(() => { waiting = undefined; launchers.clear(); });
  return {
    navigation,
    locating: (device: string) => waiting?.device === device && !waiting.signal.aborted,
    attach(launcher: Launcher) {
      launchers.add(launcher);
      // 等父画面在首次挂载或换设备时完成收起抽屉的 effect。
      queueMicrotask(deliver);
      navigation.invalidateControls?.();
      return () => { launchers.delete(launcher); navigation.invalidateControls?.(); };
    },
  };
}

// 由激活上下文持有注册和绑定，子视图的 navigation 生命周期更短。
export const LauncherNameContext = createContext<ReturnType<typeof registerLauncherName>>(undefined);
