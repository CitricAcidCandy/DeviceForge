import type { HostContext, NavigationAccess } from '@deviceforge/plugin-sdk';
import { deviceKey } from '@deviceforge/business-kit/device';
import type { DeviceAppsServices } from './services.ts';

export const applicationName = 'application.name';

// 只定位实际显示的名称，不能把包名或其他设备的旧详情当成名称。
export function nameRow(services: DeviceAppsServices) {
  const { list, report } = services.drafts.apps;
  const key = deviceKey(services.reference);
  if (list.value?.key !== key) return -1;
  const { identifiers, applications } = list.value.data;
  const detail = report.value?.key === key && report.value.capability === 'app.detail' ? report.value : null;
  const result = detail?.data.result;
  const label = result && typeof result === 'object' && !Array.isArray(result) ? result['label'] : null;
  const labels = new Map(applications?.map(app => [app.identifier, app.label]));
  return identifiers.findIndex(id => {
    const name = (detail?.identifier === id && typeof label === 'string' && label.trim()) || labels.get(id);
    return !!name?.trim() && name !== id;
  });
}

type Panel = { services: DeviceAppsServices; show: (signal: AbortSignal) => void };
// instances.retain 用激活上下文创建服务，publicContext 浅拷贝保留其 navigation。
// 这里不能改用 view.mount 收到的子视图上下文。
const panels = new WeakMap<NavigationAccess, (panel: Panel) => () => void>();

export function registerApplicationName(context: HostContext) {
  const nav = context.navigation;
  if (!nav?.registerControl) return;
  const mounted = new Set<Panel>();
  let waiting: { key: string; signal: AbortSignal } | undefined;
  const current = () => [...mounted].find(panel => panel.services.matchesTarget());
  function deliver() {
    const panel = current();
    if (!panel || !waiting) return;
    const { key, signal } = waiting;
    waiting = undefined;
    if (!signal.aborted && key === deviceKey(panel.services.reference) && nameRow(panel.services) >= 0)
      panel.show(signal);
  }
  panels.set(nav, panel => {
    mounted.add(panel);
    deliver();
    nav.invalidateControls?.();
    return () => { mounted.delete(panel); nav.invalidateControls?.(); };
  });
  const control = {
    id: applicationName, title: '应用名称', type: 'text', publicAnchor: true,
    pageId: 'deviceforge_devices.page', path: ['设备', '设备应用'], requirements: ['device:selected'],
    availability() {
      if (!context.devices?.snapshot().selection) return { available: false, reason: 'missing_context' };
      const panel = current();
      if (!panel) return { available: true };
      return nameRow(panel.services) < 0 ? { available: false, reason: 'no_data' } : { available: true };
    },
    present(signal: AbortSignal) {
      waiting = { key: deviceKey(context.devices?.snapshot().selection ?? null), signal };
      deliver();
    },
  };
  context.onDispose(nav.registerControl(control).dispose);
  context.onDispose(() => { panels.delete(nav); mounted.clear(); });
}

export function mountApplicationNames(services: DeviceAppsServices, show: Panel['show']) {
  const nav = services.context.navigation;
  return nav ? panels.get(nav)?.({ services, show }) : undefined;
}
