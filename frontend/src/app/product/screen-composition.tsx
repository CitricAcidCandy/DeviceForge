import { useEffect, useState, useSyncExternalStore } from 'react';
import type { HostContext } from '../../plugin-sdk/index.ts';
import { DeviceScreen } from '../../pages/devices/screen/index.tsx';
import type { LaunchSampling } from '../../pages/devices/screen/StudioStage.tsx';
import type { ProductServices } from './services.ts';
import { DEVICE_SCREEN_ACTIONS, DEVICE_WORKBENCH_PANE_EVENT, DEVICES_PLUGIN_ID } from '@deviceforge/devices/model';

export function ScreenComposition({ services, context, screenInstanceId, active }: {
  readonly services: ProductServices;
  readonly context: HostContext;
  readonly screenInstanceId: string;
  readonly active: boolean;
}) {
  const [panelOpen, setPanelOpen] = useState(false);
  const [launcherRequest, requestLauncher] = useState(0);
  const points = context.extensions?.points;
  const readSlot = () => {
    if (!points || context.signal.aborted) return null;
    const slot = points.list(DEVICE_SCREEN_ACTIONS).find((entry) => entry.state === 'active' &&
      entry.provider.pluginId === DEVICES_PLUGIN_ID && entry.data === screenInstanceId);
    const element: unknown = typeof slot?.payload === 'function' ? slot.payload() : null;
    return element instanceof HTMLElement ? element : null;
  };
  const actionTarget = useSyncExternalStore((notify) => {
    const release = points?.subscribe(notify);
    return () => { void release?.(); };
  }, readSlot, () => null);
  useEffect(() => {
    const release = context.extensions?.subscribeEvent(DEVICE_WORKBENCH_PANE_EVENT, (event) => {
      const data = event.data;
      if (!active || context.signal.aborted || !data || typeof data !== 'object' || Array.isArray(data) ||
          data.screenInstanceId !== screenInstanceId || data.pane !== 'apps' && data.pane !== 'params') return;
      setPanelOpen(data.pane === 'params');
      if (data.pane === 'apps') requestLauncher((value) => value + 1);
    });
    return () => { void release?.(); };
  }, [active, context, screenInstanceId]);
  async function sampleOnLaunch(name: string, signal: AbortSignal, settings: LaunchSampling) {
    const target = services.runtime.devices.snapshot().selection;
    if (!target || !context.extensions) throw new Error('设备或性能服务不可用');
    return context.extensions.callService('deviceforge_performance.api', '1', {
      action: 'sampleOnLaunch', input: { device_id: target.localId, package: name,
        provider_id: target.providerId, generation: target.generation, ...settings },
    }, signal);
  }
  const pages = context.ui?.catalog().pages.filter((page) => !page.navigation?.hidden && page.route !== '/devices') ?? [];
  return <DeviceScreen services={services} active={active} onPaneChange={() => setPanelOpen(true)}
    studio={{ pages, actionTarget, panelOpen: panelOpen && active, setPanelOpen, launcherRequest, sampleOnLaunch }} />;
}
