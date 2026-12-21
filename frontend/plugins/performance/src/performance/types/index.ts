import type { components } from '@deviceforge/contracts/api';
import type { HostContext, Job } from '@deviceforge/plugin-sdk';

// 保留生成的会话与旧请求结构，在插件内补充设备请求和流读数。
export type PerformanceSession = components['schemas']['PerformanceSession'];
export type PerformanceSource = PerformanceSession['source'];
export type PerformanceDevice = NonNullable<NonNullable<PerformanceSource>['device']>;
type LegacyPage = components['schemas']['PerformancePage'];
export type PerformancePage = Omit<LegacyPage, 'readings'> & { readings: PerformanceReading[] };
export type PerformanceSessions = components['schemas']['PerformanceSessions'];
export type LegacyStart = PerformanceSession['request'];
export type DeviceStart = Omit<LegacyStart, 'target'> & {
  target: { device: PerformanceDevice; application_id: string };
};
export type PerformanceStart = LegacyStart | DeviceStart;
export type PerformanceMetric = {
  id: string;
  label: string;
  unit: string;
  scope: 'process' | 'device';
  value: number | null;
};
export type PerformanceReading = LegacyPage['readings'][number] & { metrics?: PerformanceMetric[] | null };
export type PerformanceDeviceObservation = NonNullable<PerformanceReading['device_observation']>;
export type PerformanceBatteryObservation = NonNullable<PerformanceDeviceObservation['battery']>;
export type PerformanceTemperature = PerformanceDeviceObservation['temperatures'][number];
export type PerformanceGateway = Pick<HostContext, 'submit' | 'getJob'>;
export type PerformanceAction =
  | 'start'
  | 'inspect'
  | 'pause'
  | 'resume'
  | 'stop'
  | 'samples'
  | 'list'
  | 'capabilities';

// 能力响应目前没有生成组件；这里只定义校验后的消费视图。
export interface PerformanceCapabilities {
  readonly mode?: 'stream';
  readonly metrics: readonly string[];
  readonly fps: boolean;
  readonly deviceObservation: boolean;
  readonly sourceLabel: string;
  readonly scope: 'main_process';
  readonly maxSamples: number;
  readonly sampleTimeoutMs: number;
}
export interface PerformanceOutcome<T> {
  readonly data: T;
  readonly job: Job;
  readonly submitLogId: string | null;
  readonly logId: string | null;
}
export interface PerformanceSnapshot {
  readonly selection: string | null;
  readonly session: PerformanceSession | null;
  readonly readings: readonly PerformanceReading[];
  readonly nextAfter: number;
  readonly pending: boolean;
  readonly needsReconcile: boolean;
  readonly liveAvailable: boolean;
  readonly error: unknown;
}
export interface PerformanceOptions {
  readonly pollIntervalMs?: number;
}
