import type { DeviceRef, HostContext } from '@deviceforge/plugin-sdk';
import type { SessionScreenSource } from '@deviceforge/business-kit/media';
import type { ScreenAppIconProvider, ScreenAppInstaller } from '@deviceforge/devices/model';
import { isRecord } from '@deviceforge/business-kit/api';
import { installationSource } from './features/plugin-installations/index.ts';

export function createScreenServices(context: HostContext, source: SessionScreenSource, signal: AbortSignal, sourceId: string, sharedTarget?: DeviceRef) {
  const { devices, artifacts, transport } = context;
  if (!devices || !artifacts || !transport) throw new Error('缺少设备、产物或传输能力');
  const media = source.connect(signal, sharedTarget);
  const pluginInstallations = installationSource(transport);
  return {
    ...media, sourceId, context, devices, artifacts, pluginInstallations,
    get closing() { return media.closing; },
    dispose() { return media.dispose(); },
    messages: { warning(title: string, options: { description: string; logId: string | null }) {
      void context.extensions?.callService('host.message', '1', { action: 'publish', level: 'warning', title,
        description: options.description, ...(options.logId ? { logId: options.logId } : {}) }, context.signal).catch(() => {});
    } },
    async dependencies(id: string, signal: AbortSignal) {
      const { data } = await transport.request({ path: '/api/v2/plugin-dependencies/release/' + encodeURIComponent(id) }, signal);
      if (!isRecord(data) || !Array.isArray(data.dependencies)) throw new Error('依赖目录无效');
      const dependencies = data.dependencies.map(d => {
        if (!isRecord(d) || typeof d.id !== 'string') throw new Error('依赖信息无效');
        return { id: d.id, status: d.status, required: d.required === true, version: d.version, version_requirement: d.version_requirement };
      });
      return { data: { dependencies } };
    },
  };
}
export type ScreenServices = ReturnType<typeof createScreenServices>;

export type LauncherServices = Pick<ScreenServices, 'context' | 'devices' | 'operations' | 'artifacts' | 'deviceLogs'> & {
  readonly installer?: ScreenAppInstaller;
  readonly appIcons?: ScreenAppIconProvider;
};
