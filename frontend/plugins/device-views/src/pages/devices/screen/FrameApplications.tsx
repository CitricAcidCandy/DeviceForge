import { useEffect, useRef, useState } from 'react';
import type { HostContext } from '@deviceforge/plugin-sdk';
import { DEVICE_WORKBENCH_PANE_EVENT, deviceIdentity, type DeviceScreenSource } from '@deviceforge/devices/model';
import { capabilityGate } from '@deviceforge/business-kit/device';
import { createOperationSource } from '@deviceforge/business-kit/platform';
import { useSnapshot } from '../../../ui.tsx';
import type { LauncherServices } from '../../../services.ts';
import { AppLauncher, launcherActions } from './AppLauncher.tsx';
import type { LaunchSampling } from './StudioStage.tsx';

export function launchSampler(context: HostContext, identity: string) {
  return async (name: string, signal: AbortSignal, settings: LaunchSampling) => {
    const ref = context.devices?.snapshot().selection;
    if (!ref || deviceIdentity(ref) !== identity || !context.extensions) throw new Error('设备已切换或性能服务不可用');
    return context.extensions.callService('deviceforge_performance.api', '1', {
      action: 'sampleOnLaunch', input: { target: { device: { provider_id: ref.providerId,
        generation: ref.generation, local_id: ref.localId }, application_id: name }, ...settings },
    }, signal);
  };
}

// 帧来源不需要创建媒体会话。安装器与图标提供者由平台插件通过画面来源协议注入。
export function useFrameApplications(context: HostContext, identity: string, instanceId: string, source?: DeviceScreenSource) {
  const [services, setServices] = useState<LauncherServices | null>(null);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const devices = context.devices!;
  const snapshot = useSnapshot(devices);
  const supported = deviceIdentity(snapshot.selection) === identity && snapshot.selected?.state === 'online' &&
    snapshot.selected.capabilities.some(c => c.id === 'packages' && c.version === 1 && c.available);
  const installer = source?.installer;
  const appIcons = source?.appIcons;
  useEffect(() => {
    if (!supported || !context.artifacts || !context.listOperations || !context.subscribeOperations) return;
    const operations = createOperationSource(context);
    const base: LauncherServices = {
      context, operations, devices, artifacts: context.artifacts,
      ...(installer ? { installer } : {}),
      ...(appIcons ? { appIcons } : {}),
    };
    setServices(base);
    const off = context.extensions?.subscribeEvent(DEVICE_WORKBENCH_PANE_EVENT, ({ data }) => {
      if (data && typeof data === 'object' && !Array.isArray(data) && data.screenInstanceId === instanceId)
        setOpen(data.pane === 'apps');
    });
    return () => { void off?.(); operations.dispose(); setOpen(false); setServices(null); };
  }, [context, devices, instanceId, supported, identity, installer, appIcons]);
  if (!supported || !services) return {};
  return { apps: true, appRef: trigger, launcherOpen: open, toggleLauncher: () => setOpen(value => !value),
    launcher: <FrameLauncher open={open} key={identity} services={services} identity={identity} trigger={trigger} show={() => setOpen(true)} close={() => setOpen(false)} /> };
}

function FrameLauncher({ open, services, identity, trigger, close, show }: {
  open: boolean; services: LauncherServices; identity: string; trigger: React.RefObject<HTMLButtonElement | null>; close: () => void; show: () => void;
}) {
  const snapshot = useSnapshot(services.devices);
  const catalog = useSnapshot(services.operations);
  const refresh = () => { void services.operations.list(services.context.signal).catch(() => {}); };
  useEffect(() => {
    if (open && !catalog.pending && !catalog.result && !catalog.error) refresh();
  }, [open, catalog]);
  if (!snapshot.selection || deviceIdentity(snapshot.selection) !== identity) return null;
  const operations = catalog.pending ? [] : catalog.result?.data ?? [];
  return <AppLauncher open={open} services={services} trigger={trigger} target={snapshot.selection} progressTarget={null}
    screen={null} frame={null} landscape={false} close={close} show={show}
    listing={capabilityGate(snapshot, operations, 'packages')} recents={capabilityGate(snapshot, operations, 'app.recents')}
    catalogPending={catalog.pending} refreshCatalog={refresh} actions={launcherActions(snapshot, operations)}
    sampleOnLaunch={launchSampler(services.context, identity)} />;
}
