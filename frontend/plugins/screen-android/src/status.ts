import type { HostContext } from '@deviceforge/plugin-sdk';
import type { MirrorStatus } from '@deviceforge/devices/model';
import { createPublicGateway } from '@deviceforge/business-kit/platform';
import { createMirroring } from './features/mirroring/index.ts';
import { mirroringOperation } from './features/mirroring/models/catalog.ts';
import { decodeStreamDefinitions, MIRRORING_OPEN } from './features/mirroring-streaming/utils/rules.ts';
import { WEBRTC_OPEN } from './features/mirroring-streaming/services/webrtc-signaling.ts';
import { createSessionGateway } from './session/gateway.ts';

// 仅读取公开目录和工具状态，不创建媒体对象、不连接设备、不申请录制。
export async function androidMirrorStatus(context: HostContext, signal: AbortSignal): Promise<MirrorStatus> {
  const { transport, artifacts } = context;
  if (!transport || !artifacts || !context.onCleanup) return { ready: false, reason: '当前宿主缺少投屏会话能力' };
  const definitions = await createSessionGateway(transport).definitions(signal);
  signal.throwIfAborted();
  const { sessions } = decodeStreamDefinitions(definitions.data, definitions.logId);
  const web = sessions.some(s => s.id === WEBRTC_OPEN);
  const video = sessions.some(s => s.id === MIRRORING_OPEN);
  if (!web && !video) return { ready: false, reason: '请安装并启用 Android 投屏与录制服务' };
  if (!(web && typeof RTCPeerConnection === 'function' && typeof MediaStream === 'function') &&
    !(video && typeof VideoDecoder === 'function' && typeof EncodedVideoChunk === 'function'))
    return { ready: false, reason: '当前浏览器不支持已注册的 Android 投屏方式' };

  const mirroring = createMirroring(createPublicGateway(context), artifacts, { operations: { list: context.listOperations } });
  try {
    const catalog = await mirroring.refreshOperations(signal);
    if (!catalog.data.some(item => item.id === mirroringOperation('runtime.status')))
      return { ready: null, reason: '当前投屏服务未提供运行环境检查' };
    const { data } = await mirroring.runtimeStatus(signal);
    if (!data.live_stream) return { ready: false, reason: '当前 Android 投屏服务仅支持录制' };
    if (!data.live_configured) return { ready: false, reason: '请配置 Android 投屏服务的 scrcpy-server' };
    return { ready: true, reason: null };
  } finally { mirroring.dispose(); }
}
