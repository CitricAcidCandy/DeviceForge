import { trackUpload } from '../../../services/api/upload-progress.ts';
import type { ProductServices } from '../../../app/product/services.ts';
import { withSelectedDevice } from '../../../app/product/device-target.ts';
import {
  decodeDeviceBusinessResult, deviceAction, executeDeviceTask, sameDevice, type CapabilityGate,
} from '../../../features/device-apps/index.ts';
import { prepareApksInstallInput } from '../../../features/package-analysis/index.ts';
import type { DeviceRef } from '../../../plugin-sdk/index.ts';

export type InstallGates = Record<'apk' | 'apks', CapabilityGate>;

export function packageFormat(file: File) {
  return /\.(apk|apks|aab)$/i.exec(file.name)?.[1]?.toLowerCase();
}

export function installPackage(services: ProductServices, target: DeviceRef, gates: InstallGates,
  file: File, signal: AbortSignal, progress: (step: string, percent?: number) => void) {
  const format = packageFormat(file);
  if (!format || !file.size) throw new Error('请选择有效的 APK、APKS 或 AAB 文件');
  const gate = format === 'apk' ? gates.apk : gates.apks;
  if (!gate.capability) throw new Error(gate.reason || '设备暂不支持安装此格式');
  return withSelectedDevice(services, signal, async (reference, active) => {
    if (!sameDevice(target, reference)) throw new Error('设备已切换，请重新拖入安装包');
    progress('正在上传');
    const uploaded = await trackUpload(file, bytes => {
      if (active.aborted) return;
      const percent = Math.floor(bytes / file.size * 100);
      if (percent >= 100) progress('正在校验安装包');
      else progress('正在上传 ' + percent + '%', percent);
    }, () => services.artifactBrowser.upload(file.name, file, active));
    active.throwIfAborted();
    let artifactId = uploaded.data.id;
    if (format === 'aab') {
      progress('正在构建 APKS');
      const built = await services.packageAnalysis.buildApks({ artifact_id: artifactId, mode: 'default' }, active);
      active.throwIfAborted();
      const archive = built.data.artifacts.find((item) => item.filename === 'built.apks');
      if (!archive) throw new Error('构建结果缺少 APKS 文件');
      artifactId = archive.id;
    }
    progress('正在安装到设备');
    const input = { artifact_id: artifactId };
    const request = deviceAction(reference, gate, format === 'apk' ? input : prepareApksInstallInput(input));
    return executeDeviceTask(services, format === 'apk' ? 'app.install' : 'app.install_apks',
      request, active, decodeDeviceBusinessResult);
  });
}
