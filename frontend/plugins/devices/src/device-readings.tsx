import { useState } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import type { useDeviceTelemetry } from './device-telemetry.ts';

const defaults = [
  { key: 'fps', label: '帧率', unit: 'fps' },
  { key: 'cpu', label: 'CPU', unit: '%' },
  { key: 'memory', label: '内存', unit: 'MiB' },
] as const;
type Metric = typeof defaults[number] | { key: string; label: string; unit: string; scope: 'device' | 'process' };
type Samples = ReturnType<typeof useDeviceTelemetry>;

function metricsFor(point: Samples[number] | undefined): readonly Metric[] {
  return point?.metrics?.map(({ id, label, unit, scope }) => ({ key: id, label, unit, scope })) ?? defaults;
}

function reading(point: Samples[number] | undefined, metric: Metric) {
  if (!point) return null;
  if (!('scope' in metric)) return point[metric.key] ?? null;
  return point.metrics?.find((item) => item.id === metric.key && item.scope === metric.scope && item.unit === metric.unit)?.value ?? null;
}

function SampleTime({ time }: { readonly time: number }) {
  const date = new Date(time);
  return <time dateTime={date.toISOString()} className="font-mono text-xs text-studio-legend">{date.toLocaleTimeString('zh-CN', { hour12: false })}</time>;
}

export function CurrentReadings({ samples }: { readonly samples: Samples }) {
  const latest = samples.at(-1);
  if (!latest) return null;
  return <section aria-label="当前设备最近采样" className="shrink-0 border-t border-hairline pt-2 text-xs text-studio-legend @min-[840px]/device:mt-3 @min-[840px]/device:pt-[11px]">
    <div className="flex justify-between"><span>当前设备 · 最近采样</span><SampleTime time={latest.time} /></div>
    <div className="mt-1 flex flex-wrap justify-between gap-x-2 gap-y-1">
      {metricsFor(latest).map((metric) => {
        const { key, label, unit } = metric;
        const value = reading(latest, metric);
        return value == null ? null : <span key={key}>{label} <strong className="font-mono text-studio-black">{value.toFixed(key === 'memory' ? 0 : 1)} {unit}</strong></span>;
      })}
    </div>
  </section>;
}

function Trend({ samples, metric }: { readonly samples: Samples; readonly metric: Metric }) {
  const values = samples.flatMap((point) => reading(point, metric) ?? []);
  const first = samples[0]?.time, last = samples.at(-1)?.time;
  if (values.length < 2 || first == null || last == null || last <= first) {
    return <p className="hidden h-full items-center justify-center text-sm text-studio-legend @min-[1100px]/device:flex">等待更多采样…</p>;
  }
  const duration = last - first;
  const bottom = Math.min(0, ...values);
  const range = Math.max(1, Math.max(...values) - bottom);
  let connected = false;
  const path = samples.map((point) => {
    const value = reading(point, metric);
    if (value === null) { connected = false; return ''; }
    const command = connected ? 'L' : 'M';
    connected = true;
    return `${command}${(point.time - first) * 328 / duration} ${82 - (value - bottom) * 76 / range}`;
  }).join(' ');
  return <figure aria-label="性能趋势" className="@min-[1100px]/device:px-3 @min-[1100px]/device:py-1">
    <svg viewBox="0 0 328 88" preserveAspectRatio="none" role="img" aria-label={`${metric.label}趋势，峰值 ${Math.max(...values).toFixed(1)} ${metric.unit}`} className="block h-16 w-full text-studio-black @min-[840px]/device:@max-[1100px]/device:h-[88px]" fill="none">
      <path d="M0 6H328 M0 44H328 M0 82H328" className="stroke-studio-grid" strokeDasharray="2 4" />
      <path d={path} strokeWidth="2.25" strokeLinejoin="round" className="stroke-current" />
    </svg>
    <figcaption className="flex justify-between font-mono text-xs text-studio-legend">
      <span>−{(duration / 1000).toFixed(1)} s</span><span>{metric.label} · {metric.unit}</span>
      <span>0 s</span>
    </figcaption>
  </figure>;
}

export function DeviceReadings({ samples }: { readonly samples: Samples }) {
  const { cn } = hostUi();
  const [choice, choose] = useState<Metric>(defaults[0]);
  const latest = samples.at(-1);
  const metrics = metricsFor(latest);
  const available = metrics.filter((metric) => reading(latest, metric) !== null);
  const active = available.find(({ key }) => key === choice.key) ?? available[0];
  return <section aria-label="最近采样" className="min-w-0 border-t border-hairline pt-2 text-studio-black @min-[840px]/device:pt-3 @min-[1100px]/device:pt-[19px]">
    <div className="flex h-6 items-center justify-between gap-2">
      <h3 className="flex min-w-0 items-baseline gap-2 text-[16px] font-semibold leading-6 @min-[840px]/device:text-[18px]">最近采样 {latest && <SampleTime time={latest.time} />}</h3>
      <a href="#/performance" className="shrink-0 rounded px-1 text-sm font-medium hover:bg-surface-hover focus-visible:outline-current">{active ? '查看详情' : '打开性能页'} →</a>
    </div>
    <div role="group" aria-label="切换性能指标" className="mt-2 grid grid-cols-3 gap-2 @min-[1100px]/device:mt-[11px]">
      {metrics.map((metric) => {
        const value = reading(latest, metric);
        const selected = active?.key === metric.key;
        const display = value == null ? '—' : value.toFixed(metric.key === 'memory' ? 0 : 1);
        return <button key={metric.key} type="button" disabled={value == null} aria-pressed={selected}
          onClick={() => choose(metric)} className="min-w-0 rounded-t-md text-left transition-colors enabled:hover:bg-surface-hover focus-visible:outline-current disabled:text-studio-legend motion-reduce:transition-none">
          <span className="block text-[13px] font-medium leading-5">{metric.label} <span className="font-mono text-xs">{metric.unit}</span></span>
          <span className={cn('mt-[3px] block truncate text-[26px] font-semibold leading-8 tracking-[-0.04em] tabular-nums @min-[840px]/device:leading-[46px] @min-[1100px]/device:h-[46px]',
            display.length > 4 ? '@min-[840px]/device:text-[30px]' : '@min-[840px]/device:text-[38px]')}
            title={value == null ? '暂无读数' : `${value} ${metric.unit}`}>{display}</span>
          <span aria-hidden="true" className={cn('mt-[7px] block h-[3px]', selected ? 'bg-studio-black' : 'bg-transparent')} />
        </button>;
      })}
    </div>
    <div className="mt-[7px] @min-[1100px]/device:h-[88px] @min-[1100px]/device:rounded-lg @min-[1100px]/device:bg-surface-sunken">
      {active ? <Trend samples={samples} metric={active} /> :
        <p className="flex min-h-12 items-center justify-center rounded-lg bg-surface-sunken px-3 text-center text-sm text-studio-legend @min-[840px]/device:min-h-[88px]">这台设备暂无近期采样。</p>}
    </div>
  </section>;
}
