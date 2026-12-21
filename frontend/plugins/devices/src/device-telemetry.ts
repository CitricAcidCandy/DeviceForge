import type { DeviceRef, HostContext } from '@deviceforge/plugin-sdk';
import { useCallback, useSyncExternalStore } from 'react';

export interface TelemetryPoint {
  readonly time: number;
  readonly fps?: number | null;
  readonly cpu?: number | null;
  readonly memory?: number | null;
  readonly metrics?: readonly { id: string; label: string; scope: 'process' | 'device'; unit: string; value: number | null }[];
}

const empty: readonly TelemetryPoint[] = Object.freeze([]);
const owner = 'deviceforge_performance';
const point = { id: `${owner}.telemetry`, version: '1' };

function metric(value: unknown, max: number) {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max);
}

function validStream(item: { pid?: unknown; metrics?: unknown }): boolean {
  if (typeof item.pid !== 'number' || !Number.isSafeInteger(item.pid) || item.pid <= 0 ||
      !Array.isArray(item.metrics) || !item.metrics.length || item.metrics.length > 16) return false;
  const seen = new Set<string>();
  for (const m of item.metrics) {
    if (!m || typeof m.id !== 'string' || !/^[a-z][a-z0-9_]{0,47}$/.test(m.id) || seen.has(m.id) ||
        typeof m.label !== 'string' || !m.label.trim() || [...m.label].length > 32 ||
        typeof m.unit !== 'string' || !m.unit.trim() || [...m.unit].length > 16 ||
        (m.scope !== 'process' && m.scope !== 'device') ||
        (m.value !== null && !Number.isFinite(m.value))) return false;
    seen.add(m.id);
  }
  return true;
}

function validPoints(value: unknown, now: number, stream = false): value is readonly TelemetryPoint[] {
  if (!Array.isArray(value) || !value.length || value.length > 60) return false;
  let previous = now - 60_000;
  for (const item of value) {
    if (!item || !Number.isSafeInteger(item.time) || item.time <= now - 60_000 || item.time > now ||
        item.time < previous) return false;
    if (stream ? !validStream(item) : item.metrics !== undefined || !metric(item.fps, 1000) || !metric(item.cpu, 100) ||
        !metric(item.memory, Number.MAX_SAFE_INTEGER) ||
        (item.fps === null && item.cpu === null && item.memory === null)) return false;
    previous = item.time;
  }
  return true;
}

function read(context: HostContext, reference: DeviceRef | null): readonly TelemetryPoint[] {
  const points = context.extensions?.points;
  if (context.signal.aborted || !points || !reference || !context.devices) return empty;
  try {
    const device = context.devices.snapshot().selected;
    if (device?.state !== 'online' || device.reference.providerId !== reference.providerId ||
        device.reference.generation !== reference.generation || device.reference.localId !== reference.localId) return empty;
    const definition = points.catalog().definitions.find((entry) => entry.id === point.id && entry.version === point.version);
    if (definition?.provider.pluginId !== owner) return empty;
    const source = points.list(point).find((entry) => entry.state === 'active' && entry.id === `${point.id}.latest` &&
      entry.provider.pluginId === owner && entry.provider.generation === definition.provider.generation);
    if (typeof source?.payload !== 'function') return empty;
    const data: unknown = source.payload();
    if (!data || typeof data !== 'object' || !('providerId' in data) || data.providerId !== reference.providerId ||
        !('generation' in data) || data.generation !== reference.generation ||
        !('localId' in data) || data.localId !== reference.localId || !('points' in data)) return empty;
    if ('streamPoints' in data) return validPoints(data.streamPoints, Date.now(), true) ? data.streamPoints : empty;
    return validPoints(data.points, Date.now()) ? data.points : empty;
  } catch {
    return empty;
  }
}

export function useDeviceTelemetry(context: HostContext, reference: DeviceRef | null): readonly TelemetryPoint[] {
  const subscribe = useCallback((notify: () => void) => {
    const { extensions, devices, signal } = context;
    if (!extensions?.points || !devices || signal.aborted) return () => {};
    const releases = [extensions.points.subscribe(notify), devices.subscribe(notify),
      extensions.subscribeEvent(`${point.id}.changed`, notify)];
    signal.addEventListener('abort', notify, { once: true });
    return () => {
      signal.removeEventListener('abort', notify);
      for (const release of releases) void release();
    };
  }, [context]);
  return useSyncExternalStore(subscribe, () => read(context, reference), () => empty);
}
