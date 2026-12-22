import type { DeviceAccess, DeviceProviderInfo } from '@deviceforge/plugin-sdk';
import { devicePlatformLabel } from './directory-display.ts';

export interface DiscoveryFailure { readonly provider: string; readonly message: string; readonly logId: string | null }
const RETRY_DELAY_MS = 800;
const SECOND_SCAN_DELAY_MS = 1200;
export const errorLog = (error: unknown): string | null => error !== null && typeof error === 'object' &&
  'logId' in error && typeof error.logId === 'string' ? error.logId : null;

function codeOf(error: unknown) {
  return error !== null && typeof error === 'object' && 'code' in error ? error.code : null;
}
function busy(error: unknown) {
  return codeOf(error) === 'conflict' && error instanceof Error && error.message.includes('发现已达到两项在途上限');
}
function platform(provider: DeviceProviderInfo) {
  return provider.id === 'android-device' ? 'Android（ADB）' : devicePlatformLabel(provider.definition.platform);
}
function reason(provider: DeviceProviderInfo, error: unknown) {
  if (busy(error)) return '其他设备扫描仍在进行，请稍后重新发现';
  switch (codeOf(error)) {
    case 'timeout': return '扫描超时，请检查连接后重新发现';
    case 'cancelled': case 'stale_device_result': return '本次扫描已中断，请重新发现';
    case 'dependency_failed':
      if (provider.id === 'android-device') return '无法读取设备列表，请在市场检查 Android 设备插件的依赖，并确认手机已开启 USB 调试';
      return '未能获取设备列表，请在市场检查该设备插件的依赖和连接状态';
    default: return error instanceof Error ? error.message : '设备发现失败，请重试';
  }
}

// 即使旧版提供者不响应取消，也要在统一的等待期限内释放界面。
function wait<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const aborted = () => reject(signal.reason);
    signal.addEventListener('abort', aborted, { once: true });
    Promise.resolve().then(() => { signal.throwIfAborted(); return work(); }).then(
      (value) => { signal.removeEventListener('abort', aborted); if (!signal.aborted) resolve(value); },
      (error: unknown) => { signal.removeEventListener('abort', aborted); reject(error); },
    );
  });
}

export async function discoverDevices(devices: DeviceAccess, signal: AbortSignal, progress: (message: string) => void) {
  const listed = await wait(() => devices.refreshProviders(signal), signal);
  const providers = listed.data;
  const failures = new Map<number, DiscoveryFailure>();
  const running = new Map<number, string>();
  let next = 0, completed = 0, total = 0, online = 0, logId = listed.logId;
  const started = Date.now();
  function report() {
    if (signal.aborted || !running.size) return;
    const seconds = Math.floor((Date.now() - started) / 1000);
    progress(`已完成 ${completed}/${providers.length} · ${[...running.values()].join('、')}${seconds >= 2 ? ' · 已用 ' + seconds + ' 秒' : ''}`);
  }
  async function worker() {
    while (next < providers.length) {
      signal.throwIfAborted();
      const index = next++, provider = providers[index]!;
      const label = platform(provider);
      const refresh = () => wait(() => devices.refreshProvider(provider.id, provider.generation, signal), signal);
      running.set(index, '正在扫描 ' + label);
      report();
      try {
        const result = await refresh().catch(async (error: unknown) => {
          // 只重试一次读取，绝不重发设备动作、旧代请求或用户取消的请求。
          if (signal.aborted || (codeOf(error) !== 'dependency_failed' && !busy(error))) throw error;
          running.set(index, label + (busy(error) ? ' 扫描繁忙，正在重试' : ' 首次扫描失败，正在重试'));
          report();
          let timer: ReturnType<typeof setTimeout> | undefined;
          try { await wait(() => new Promise<void>((resolve) => { timer = setTimeout(resolve, RETRY_DELAY_MS); }), signal); }
          finally { clearTimeout(timer); }
          return refresh();
        });
        total += result.data.devices.length;
        online += result.data.devices.filter((device) => device.state === 'online').length;
        logId = result.logId ?? logId;
      } catch (error) {
        signal.throwIfAborted();
        failures.set(index, { provider: provider.id, message: reason(provider, error), logId: errorLog(error) });
      } finally {
        completed++;
        running.delete(index);
        report();
      }
    }
  }
  // 通常串行。首轮较慢时开放第二个名额，避免单个平台冷启动挡住其余设备。
  const tick = setInterval(report, 1000);
  let delay: ReturnType<typeof setTimeout> | undefined;
  try {
    const first = worker();
    if (providers.length > 1) {
      await Promise.race([first, new Promise<void>((resolve) => { delay = setTimeout(resolve, SECOND_SCAN_DELAY_MS); })]);
    }
    await Promise.all([first, worker()]);
  } finally {
    clearTimeout(delay);
    clearInterval(tick);
  }
  const details = [...failures.entries()].sort(([a], [b]) => a - b).map(([, failure]) => failure);
  const found = total ? `发现 ${total} 台设备，${online} 台在线` : '未发现设备';
  const errors = providers.flatMap((provider, index) => {
    const failure = failures.get(index);
    return failure ? [`${platform(provider)}：${failure.message}`] : [];
  });
  return {
    outcome: details.length ? (details.length < providers.length ? 'partial' : 'failed') : 'completed',
    message: errors.length ? [...(total ? [found] : []), ...errors].join('；')
      : providers.length ? found : '暂无运行中的设备提供者',
    logId: details.length ? details.find((failure) => failure.logId)?.logId ?? null : logId,
    details,
  } as const;
}
