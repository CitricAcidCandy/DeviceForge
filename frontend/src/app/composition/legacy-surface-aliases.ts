import { HOST_DEVICE_CANVAS_SURFACE } from '../../plugin-sdk/index.ts';

/** 旧包引用与布局偏好共用同一映射。具体上下文和呈现位置由画面插件决定。 */
export const legacySurfaceAliases = [{
  from: HOST_DEVICE_CANVAS_SURFACE,
  to: { id: 'deviceforge_device_views.canvas-tools', version: '1' },
  owner: 'deviceforge_device_views', title: '设备画布工具',
}, {
  from: { id: 'deviceforge_devices.canvas-tools', version: '1' },
  to: { id: 'deviceforge_device_views.canvas-tools', version: '1' },
  owner: 'deviceforge_device_views', title: '设备画布工具',
}] as const;
