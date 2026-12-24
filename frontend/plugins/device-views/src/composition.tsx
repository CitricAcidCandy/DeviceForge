import { useEffect, useState, useSyncExternalStore } from 'react';
import { type DeviceScreenSource } from '@deviceforge/devices/model';
import { resolveSource } from './sources.ts';
import { useDockActions } from './dock-actions.ts';
import { SourceScreen } from './pages/devices/screen/SourceScreen.tsx';
import type { DeviceRef, HostContext } from '@deviceforge/plugin-sdk';
import { DeviceScreen } from './pages/devices/screen/index.tsx';
import { launchSampler } from './pages/devices/screen/FrameApplications.tsx';
import type { ScreenServices } from './services.ts';
import { deviceIdentity, targetReference, DEVICE_SCREEN_ACTIONS, DEVICE_WORKBENCH_PANE_EVENT, DEVICES_PLUGIN_ID } from './contracts.ts';

function useStudioTargets(context: HostContext, screenInstanceId: string) {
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
  const pages = context.ui?.catalog().pages.filter((page) => !page.navigation?.hidden && page.route !== '/devices') ?? [];
  return { actionTarget, pages };
}

// 兼容现有帧视图的直接挂载。只有调用方显式提供的占位内容可以作为缺失态。
export function LocalScreen({ context, screenInstanceId, identity, signal, active, children }: {
  context: HostContext; screenInstanceId: string; identity: string; signal: AbortSignal; active: boolean; children: React.ReactNode;
}) {
  const points = context.extensions?.points;
  const source = useSyncExternalStore(notify => {
    const release = points?.subscribe(notify);
    return () => { void release?.(); };
  }, () => signal.aborted ? null : resolveSource(context, identity, false)?.source ?? null, () => null);
  if (!source || !('capture' in source)) return children;
  return active ? <SourceView key={identity} context={context} screenInstanceId={screenInstanceId}
    device={identity} source={source} signal={signal} /> : null;
}

export function SourceView({ context, screenInstanceId, device, source, signal }: {
  context: HostContext; screenInstanceId: string; device: string; source: DeviceScreenSource; signal: AbortSignal;
}) {
  const studio = { ...useStudioTargets(context, screenInstanceId),
    dock: useDockActions(context, screenInstanceId, device, signal, true) };
  return <SourceScreen context={context} screenInstanceId={screenInstanceId} device={device} source={source} signal={signal} studio={studio} />;
}

export function ScreenComposition({ services, context, screenInstanceId, active, reference, signal }: {
  readonly services: ScreenServices;
  readonly context: HostContext;
  readonly screenInstanceId: string;
  readonly active: boolean;
  readonly reference?: DeviceRef | null;
  readonly signal?: AbortSignal;
}) {
  const [panelOpen, setPanelOpen] = useState(false);
  const [launcherRequest, requestLauncher] = useState(0);
  const { actionTarget, pages } = useStudioTargets(context, screenInstanceId);
  const dock = useDockActions(context, screenInstanceId, deviceIdentity(reference ?? null), signal ?? context.signal, active);
  useEffect(() => {
    const release = context.extensions?.subscribeEvent(DEVICE_WORKBENCH_PANE_EVENT, (event) => {
      const data = event.data;
      if (!active || context.signal.aborted || !data || typeof data !== 'object' || Array.isArray(data) ||
          data.screenInstanceId !== screenInstanceId || data.pane !== 'apps' && data.pane !== 'params' && data.pane !== 'close') return;
      setPanelOpen(data.pane === 'params');
      if (data.pane === 'apps') requestLauncher((value) => value + 1);
    });
    return () => { void release?.(); };
  }, [active, context, screenInstanceId]);
  const sampleOnLaunch = launchSampler(context, deviceIdentity(services.devices.snapshot().selection));
  return <DeviceScreen services={services} active={active} onPaneChange={() => setPanelOpen(true)}
    {...(reference ? { canvas: { context, canvasId: screenInstanceId, reference, signal: signal ?? context.signal } } : {})}
    studio={{ pages, actionTarget, dock, panelOpen: panelOpen && active, setPanelOpen, launcherRequest, sampleOnLaunch }} />;
}
