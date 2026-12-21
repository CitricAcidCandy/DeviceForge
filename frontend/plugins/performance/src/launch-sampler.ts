import { HostError, type HostContext } from '@deviceforge/plugin-sdk';
import { createPublicGateway } from '@deviceforge/business-kit/platform';
import { createPerformance, type Performance } from './performance/index.ts';
import { isPerformanceStart, matchesDevice } from './performance/utils/results.ts';
import type { registerTelemetry } from './telemetry.ts';

export function createLaunchSampler(context: HostContext, observe: ReturnType<typeof registerTelemetry>, lifetime: AbortSignal) {
  const active = new Map<string, AbortController>();
  return async (input: Record<string, unknown>, signal: AbortSignal) => {
    const request = {
      target: 'target' in input ? input.target : {
        device: { provider_id: input.provider_id, generation: input.generation, local_id: input.device_id },
        application_id: input.package,
      },
      interval_ms: input.interval_ms ?? 1000, duration_secs: input.duration_secs ?? 1800,
    };
    if (!isPerformanceStart(request) || !('device' in request.target))
      throw new HostError('protocol', 'invalid_target', '采样目标无效');
    if (request.interval_ms < 1000 || request.duration_secs > 1800 || request.interval_ms > request.duration_secs * 1000)
      throw new HostError('protocol', 'invalid_sampling', '自动采样间隔最短 1 秒，时长最长 30 分钟');
    const { devices } = context;
    if (!devices) throw new HostError('protocol', 'missing_devices', '性能采样缺少设备目录');
    const { device } = request.target;
    const key = JSON.stringify([device.provider_id, device.generation, device.local_id]);
    const current = () => {
      const { selection, selected } = devices.snapshot();
      return selected?.state === 'online' && [selection, selected.reference].every((ref) =>
        ref?.localId === device.local_id && ref.providerId === device.provider_id && ref.generation === device.generation);
    };
    if (!current()) throw new HostError('cancelled', 'device_changed', '设备已切换');
    if (active.has(key)) return { data: null, logId: null };
    const controller = new AbortController();
    active.set(key, controller);
    const timeout = request.duration_secs * 1000 + request.interval_ms + 10_000;
    const scope = AbortSignal.any([context.signal, lifetime, controller.signal, AbortSignal.timeout(timeout)]);
    const setup = AbortSignal.any([signal, scope]);
    const model = createPerformance(createPublicGateway(context));
    const unsubscribe = devices.subscribe(() => { if (!current()) controller.abort(); });
    scope.addEventListener('abort', () => {
      active.delete(key);
      void unsubscribe();
      model.dispose();
    }, { once: true });
    try {
      let afterId: string | null = null;
      do {
        const page = await model.list({ afterId, limit: 100 }, setup);
        if (page.data.sessions.some((session) => matchesDevice(session, device) &&
          (session.state === 'running' || session.state === 'paused'))) {
          controller.abort();
          return { data: null, logId: page.logId };
        }
        afterId = page.data.sessions.length === 100 ? page.data.next_after_id ?? null : null;
      } while (afterId);
      setup.throwIfAborted();
      const started = await model.start(request, setup);
      setup.throwIfAborted();
      observe?.(model, scope);
      await model.select(started.data.id, setup);
      // 后续追读属于插件，抽屉关闭和服务调用结束后仍须回显。
      follow(model, started.data.id, scope, controller, request.interval_ms);
      return { data: started.data.id, logId: started.logId };
    } catch (error) {
      controller.abort();
      throw error;
    }
  };
}

function follow(model: Performance, id: string, signal: AbortSignal, controller: AbortController, interval: number) {
  let timer: ReturnType<typeof setTimeout>;
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  async function read() {
    if (signal.aborted) return;
    try {
      const { data } = await model.samples(id, { after: model.snapshot().nextAfter, limit: 100 }, signal);
      if (data.session.state !== 'running' && data.session.state !== 'paused' && data.next_after >= data.session.samples) {
        controller.abort();
        return;
      }
    } catch {
      // 模型记录读取错误，下一次轮询重试，生命周期限制总等待时间。
    }
    if (!signal.aborted) timer = setTimeout(read, interval);
  }
  void read();
}
