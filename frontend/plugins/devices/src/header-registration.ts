import type { Dispose, HostContext } from '@deviceforge/plugin-sdk';
import { DEVICES_PLUGIN_ID } from './contracts.ts';
import type { WorkbenchControls } from './workbench-controls.ts';

export const DEVICE_HEADER_VIEW = `${DEVICES_PLUGIN_ID}.header`;
export const DEVICE_HEADER_POINT = Object.freeze({ id: 'deviceforge_shell.header', version: '1' });

/** 默认外壳尚未出现时贡献等待；设备页面与其他功能不依赖外壳是否启用。 */
export function registerDeviceHeader(context: HostContext, controls?: WorkbenchControls): Dispose {
  const ui = context.ui, points = context.extensions?.points;
  if (!ui || !points) return () => {};
  const actions = controls ? [
    { placement: 'tools', title: '重新发现设备' },
    { placement: 'primary', title: '连接设备' },
  ] as const : [];
  const releaseView = ui.register({ views: [{
    id: DEVICE_HEADER_VIEW, title: '当前设备', provides: ['device.context'],
    mount: async (target, mounted) => {
      const module = await import('./header.tsx');
      mounted.signal.throwIfAborted();
      return module.mountDeviceHeader(target, mounted, controls);
    },
  }, ...actions.map(({ placement, title }) => ({
    id: `${DEVICE_HEADER_VIEW}.${placement}`, title,
    mount: async (target: HTMLElement, mounted: HostContext) => {
      const module = await import('./header.tsx');
      mounted.signal.throwIfAborted();
      return module.mountDeviceHeader(target, mounted, controls, placement);
    },
  }))] });
  const releases: Dispose[] = [];
  try {
    releases.push(points.contribute({
      id: `${DEVICES_PLUGIN_ID}.header.contribution`, point: DEVICE_HEADER_POINT, mode: 'append',
      data: { pluginId: DEVICES_PLUGIN_ID, viewId: DEVICE_HEADER_VIEW },
    }).dispose);
    for (const { placement } of actions) {
      const viewId = `${DEVICE_HEADER_VIEW}.${placement}`;
      releases.push(points.contribute({ id: `${viewId}.contribution`, point: DEVICE_HEADER_POINT, mode: 'append',
        data: { pluginId: DEVICES_PLUGIN_ID, viewId, placement, pageId: 'deviceforge_devices.page' } }).dispose);
    }
    let released = false;
    return async () => {
      if (released) return;
      released = true;
      try { await Promise.all(releases.map((release) => release())); }
      finally { await releaseView(); }
    };
  } catch (error) { for (const release of releases) void release(); void releaseView(); throw error; }
}
