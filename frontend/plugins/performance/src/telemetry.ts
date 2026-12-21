import type { DeviceSnapshot, HostContext } from '@deviceforge/plugin-sdk';
import type { Performance, PerformanceSnapshot } from './performance/index.ts';

const windowMs = 60_000;

function onlineKey(snapshot: DeviceSnapshot) {
  const selected = snapshot.selected, reference = snapshot.selection;
  if (!reference || selected?.state !== 'online' || selected.reference.providerId !== reference.providerId ||
      selected.reference.localId !== reference.localId || selected.reference.generation !== reference.generation ||
      !snapshot.providers.some((provider) => provider.id === reference.providerId && provider.generation === reference.generation))
    return null;
  return JSON.stringify([reference.providerId, reference.generation, reference.localId]);
}

function project(snapshot: PerformanceSnapshot, key: string, since: number, ignoreThrough: number) {
  const session = snapshot.session, source = session?.source, device = source?.device;
  if (!session || session.id !== snapshot.selection || !source || !device ||
      !device.provider_id || !device.local_id || !device.generation ||
      device.provider_id !== source.plugin_id || device.generation !== source.generation ||
      device.local_id !== session.request.target.device_id ||
      JSON.stringify([device.provider_id, device.generation, device.local_id]) !== key) return null;

  const now = Date.now();
  const points = snapshot.readings
    .filter((reading) => reading.sequence > ignoreThrough && reading.captured_at >= since &&
      reading.captured_at > now - windowMs && reading.captured_at <= now &&
      (reading.metrics?.length || reading.fps != null || reading.cpu_share_percent != null || reading.pss_kib != null))
    .sort((left, right) => left.captured_at - right.captured_at)
    .slice(-60)
    .map((reading) => reading.metrics ? Object.freeze({
      time: reading.captured_at, pid: reading.pid,
      metrics: Object.freeze(reading.metrics.map((metric) => Object.freeze({ ...metric }))),
    }) : Object.freeze({
      time: reading.captured_at,
      fps: reading.fps ?? null,
      cpu: reading.cpu_share_percent ?? null,
      memory: reading.pss_kib == null ? null : reading.pss_kib / 1024,
    }));
  return points.length ? Object.freeze({
    providerId: device.provider_id, generation: device.generation, localId: device.local_id,
    points: Object.freeze(points),
  }) : null;
}

export function registerTelemetry(context: HostContext, pluginId: string) {
  const { extensions, devices, signal } = context;
  if (!extensions?.points || !devices) return undefined;
  const point = { id: `${pluginId}.telemetry`, version: '1' };
  let key = onlineKey(devices.snapshot());
  let since = 0;
  let current: ReturnType<typeof project> = null;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  extensions.points.define({ ...point, title: '性能会话只读采样', modes: ['append'] });
  extensions.points.contribute({
    id: `${point.id}.latest`, point, data: null, payload: () => {
      if (signal.aborted || !current) return null;
      // v1 的 points 固定为 FPS、CPU、内存，流读数单独提供，绝不猜测指标含义。
      const first = current.points[0];
      return first && 'metrics' in first
        ? Object.freeze({ ...current, points: Object.freeze([]), streamPoints: current.points })
        : current;
    },
  });
  function publish(next: ReturnType<typeof project>) {
    if (signal.aborted || current === next) return;
    clearTimeout(expiry);
    current = next;
    const first = next?.points[0];
    if (first && next) {
      expiry = setTimeout(() => {
        const remaining = next.points.filter((item) => item.time > Date.now() - windowMs);
        publish(remaining.length ? Object.freeze({ ...next, points: Object.freeze(remaining) }) : null);
      }, Math.max(0, first.time + windowMs - Date.now()));
    }
    extensions?.emitEvent(`${point.id}.changed`, null);
  }
  const releaseDevices = devices.subscribe((snapshot) => {
    const next = onlineKey(snapshot);
    if (next === key) return;
    key = next;
    since = Date.now();
    publish(null);
  });
  signal.addEventListener('abort', () => {
    void releaseDevices();
    clearTimeout(expiry);
    current = null;
  }, { once: true });

  return (performance: Pick<Performance, 'subscribe'>, view: AbortSignal) => {
    let selection: string | null = null;
    let after = 0;
    let ignoreThrough = 0;
    const unsubscribe = performance.subscribe((snapshot) => {
      if (signal.aborted || view.aborted) return;
      if (snapshot.selection !== selection) {
        selection = snapshot.selection;
        after = 0;
        ignoreThrough = 0;
        publish(null);
      }
      if (!selection) return;
      const latest = snapshot.readings.at(-1)?.sequence ?? 0;
      if (!key || !snapshot.liveAvailable || snapshot.needsReconcile || snapshot.error != null) {
        after = latest;
        ignoreThrough = latest;
        publish(null);
        return;
      }
      if (latest <= after) return;
      after = latest;
      publish(project(snapshot, key, since, ignoreThrough));
    });
    view.addEventListener('abort', unsubscribe, { once: true });
  };
}
