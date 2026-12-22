import type { ArtifactAccess, DeviceRef, HostContext } from '@deviceforge/plugin-sdk';
import { capabilityGate, decodeDeviceBusinessResult, deviceAction, executeDeviceTask, sameDevice } from '@deviceforge/business-kit/device';
import { createOperationSource, withSelectedDevice } from '@deviceforge/business-kit/platform';
import type { ScreenAppInstaller } from '@deviceforge/devices/model';
import { rememberHapIcon } from './hap-icon.ts';

export const HAP_INSTALL_LIMIT = 4 * 1024 * 1024 * 1024;

export function createHapInstaller(context: HostContext, lifetime: AbortSignal): ScreenAppInstaller {
  const { devices, artifacts } = context;
  if (!devices || !artifacts) throw new Error('鸿蒙安装需要设备与产物服务');
  const operations = createOperationSource(context);
  lifetime.addEventListener('abort', () => operations.dispose(), { once: true });
  const accepts = (file: File) => /[.]hap$/i.test(file.name);
  async function ensureCatalog(signal: AbortSignal) {
    const current = operations.snapshot();
    if (!current.pending && current.result) return current.result.data;
    const loaded = await operations.list(signal);
    return loaded.data;
  }
  function gate(target: DeviceRef, list: readonly import('@deviceforge/plugin-sdk').Operation[]) {
    const snapshot = devices!.snapshot();
    if (!sameDevice(snapshot.selection, target)) throw new Error('设备已切换，请重新选择 HAP');
    const result = capabilityGate(snapshot, list, 'app.install');
    if (result.capability?.operation !== 'plugin.harmony-device.app.install')
      throw new Error(result.reason || '当前设备未开放 HAP 安装');
    return result;
  }
  return {
    formats: 'HAP',
    accept: '.hap',
    mimeTypes: ['application/vnd.harmonyos.hap', 'application/x-hap'],
    accepts,
    async install(target, file, signal, progress) {
      if (!accepts(file) || !file.size) throw new Error('请选择非空的 .hap 文件');
      if (file.size > HAP_INSTALL_LIMIT) throw new Error('当前鸿蒙插件仅支持 4 GiB 以内的 HAP');
      const active = AbortSignal.any([signal, lifetime]);
      const catalog = await ensureCatalog(active);
      gate(target, catalog);
      const services = { context, devices, operations, artifacts };
      return withSelectedDevice(services, active, async (reference, current) => {
        if (!sameDevice(reference, target)) throw new Error('设备已切换，请重新选择 HAP');
        progress('正在上传 HAP', 0);
        const upload = artifacts.upload as (
          ...args: [...Parameters<ArtifactAccess['upload']>, ((bytes: number) => void)?]
        ) => ReturnType<ArtifactAccess['upload']>;
        const uploaded = await upload(file.name, file, current, bytes => {
          if (current.aborted) return;
          const percent = Math.min(100, Math.floor((bytes / file.size) * 100));
          progress(percent >= 100 ? '正在校验 HAP' : `正在上传 HAP ${percent}%`, percent);
        });
        current.throwIfAborted();
        const request = deviceAction(reference, gate(target, catalog), { artifact_id: uploaded.data.id });
        progress('正在安装到设备');
        const reply = await executeDeviceTask(services, 'app.install', request, current, decodeDeviceBusinessResult);
        current.throwIfAborted();
        await rememberHapIcon(context, reference, file, current);
        return reply;
      });
    },
  };
}
