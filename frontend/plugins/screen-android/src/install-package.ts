import type { ArtifactAccess } from '@deviceforge/plugin-sdk';
import type { HostContext } from '@deviceforge/plugin-sdk';
import type { OperationSource } from '@deviceforge/business-kit/platform';
import { createPublicGateway } from '@deviceforge/business-kit/platform';
import { isRecord } from '@deviceforge/business-kit/api';
import { createJobRunner, decodeArtifactEnvelope, requireArtifactNames } from '@deviceforge/business-kit/jobs';
import { withSelectedDevice } from '@deviceforge/business-kit/platform';
import {
  decodeDeviceBusinessResult, deviceAction, executeDeviceTask, sameDevice, capabilityGate,
} from '@deviceforge/business-kit/device';
import type { DeviceRef } from '@deviceforge/plugin-sdk';

export function packageFormat(file: File) {
  return /\.(apk|apks|aab)$/i.exec(file.name)?.[1]?.toLowerCase();
}

export function createInstaller(context: HostContext, operations: OperationSource, lifetime: AbortSignal) {
  const { devices, artifacts } = context;
  if (!devices || !artifacts) throw new Error('缺少设备或产物能力');
  const jobs = createPublicGateway(context);
  const services = { context, devices, artifacts, operations,
    async buildApks(input: { artifact_id: string; mode: 'default' }, signal: AbortSignal) {
      const runner = createJobRunner(jobs);
      try {
        return await runner.execute('plugin.android-packages.build_apks', input, signal, (raw, logId) => {
          const result = decodeArtifactEnvelope(raw, '构建 APKS', logId);
          requireArtifactNames(result, ['built.apks'], '构建 APKS', logId);
          if (!isRecord(result.result) || result.result.mode !== input.mode) throw new Error('构建模式与请求不符');
          return result;
        });
      } finally { runner.dispose(); }
    },
  };
  return {
    formats: 'APK · APKS · AAB', mimeTypes: ['application/vnd.android.package-archive'],
    accepts: (file: File) => !!packageFormat(file),
    install(target: DeviceRef, file: File, signal: AbortSignal, progress: (step: string, percent?: number) => void) {
      const format = packageFormat(file);
      if (!format || !file.size) throw new Error('请选择有效的 APK、APKS 或 AAB 文件');
      const gate = capabilityGate(devices.snapshot(), operations.snapshot().result?.data ?? [], format === 'apk' ? 'app.install' : 'app.install_apks');
      if (!gate.capability) throw new Error(gate.reason || '设备暂不支持安装此格式');
      return withSelectedDevice(services, AbortSignal.any([signal, lifetime]), async (reference, active) => {
        if (!sameDevice(target, reference)) throw new Error('设备已切换，请重新拖入安装包');
        progress('正在上传');
        const upload: (...args: [...Parameters<ArtifactAccess['upload']>, (bytes: number) => void]) => ReturnType<ArtifactAccess['upload']> = services.artifacts.upload;
        const uploaded = await upload(file.name, file, active, bytes => {
          if (active.aborted) return;
          const percent = Math.floor(bytes / file.size * 100);
          if (percent >= 100) progress('正在校验安装包');
          else progress('正在上传 ' + percent + '%', percent);
        });
        active.throwIfAborted();
        let artifactId = uploaded.data.id;
        if (format === 'aab') {
          progress('正在构建 APKS');
          const built = await services.buildApks({ artifact_id: artifactId, mode: 'default' }, active);
          active.throwIfAborted();
          const archive = built.data.artifacts.find((item) => item.filename === 'built.apks');
          if (!archive) throw new Error('构建结果缺少 APKS 文件');
          artifactId = archive.id;
        }
        progress('正在安装到设备');
        const input = { artifact_id: artifactId };
        const request = deviceAction(reference, gate, input);
        return executeDeviceTask(services, format === 'apk' ? 'app.install' : 'app.install_apks',
          request, active, decodeDeviceBusinessResult);
      });
    },
  };
}
