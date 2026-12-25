import type { WebPlugin } from '@deviceforge/plugin-sdk';
import { registerBusinessWorkspace } from '@deviceforge/business-kit/workspace';
import { registerPerformancePublicService } from './public-service.ts';
import { samplingControl } from './sampling-control.ts';
import { registerTelemetry } from './telemetry.ts';

export default function createPerformancePlugin(identity: Pick<WebPlugin, 'id' | 'version' | 'apiVersion'>): WebPlugin {
  return {
    ...identity, panels: [],
    async activate(context) {
      const observe = registerTelemetry(context, identity.id);
      registerPerformancePublicService(context, identity.id, observe);
      registerBusinessWorkspace(context, {
        pluginId: identity.id, title: '性能与调用栈', route: '/performance',
        navigation: { group: '深度调试', order: 30, icon: 'activity', description: '查看实时指标、截图和 Android 录制报告' },
        operations: ['performance.start', 'performance.inspect', 'performance.samples',
          'performance.pause', 'performance.resume', 'performance.stop',
          'performance.list', 'performance.capabilities', 'android.performance.start',
          'android.performance.capabilities', 'plugin.android-device.stack.probe',
          'plugin.android-device.profile.record'],
        provides: ['performance.workspace'],
        async mount(target, current) {
          const view = await import('./view.tsx');
          current.signal.throwIfAborted();
          return view.mountPerformance(target, current, observe);
        },
      });
      const handle = context.navigation?.registerControl?.({ ...samplingControl, publicAnchor: true, pageId: identity.id + '.page' });
      if (handle) context.onDispose(handle.dispose);
    },
  };
}
