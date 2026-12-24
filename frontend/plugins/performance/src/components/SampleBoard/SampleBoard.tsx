import { useMemo, useState } from 'react';
import { chartValue, fpsValue } from './chart-domain.ts';
import { MetricPanel } from './MetricPanel.tsx';
import { StackSection } from './StackSection.tsx';
import { FrameStrip } from './FrameStrip.tsx';
import { timelineRatio, timePosition } from './timeline.ts';
import type { SampleBoardProps } from './types.ts';
import type { PerformanceMetric } from '../../performance/index.ts';

function fixed(value: number | null, digits = 1, unit = '') {
  return value === null ? '—' : `${value.toFixed(digits)}${unit}`;
}

function memory(value: number | null) {
  return value === null ? '—' : fixed(value / 1024 / 1024, 2);
}

const comparisonRow = 'grid grid-cols-[var(--readings)_minmax(0,1fr)] items-center pl-(--start) pr-(--end) @max-[600px]/performance:grid-cols-1 @max-[600px]/performance:grid-rows-[auto_90px] @max-[600px]/performance:pt-3';

function CursorTools({ samples, span, selected, session, onSelect }: SampleBoardProps) {
  const time = samples[selected]?.t ?? 0;
  const lag = Math.max(0, span - time);
  const live = session?.running;
  const locked = live ? !session.following : selected !== samples.length - 1;
  const position = timelineRatio(time, span) * 100;
  const action = session?.running ? session.follow : () => onSelect(samples.length - 1);
  return (
    <div data-side={position > 50 ? 'left' : 'right'} data-live-lock={live && locked}
      className="relative flex min-h-8 flex-wrap items-center gap-x-4 text-studio-note text-studio-legend data-[side=right]:justify-end @max-[490px]/plot:pb-9 @max-[670px]/plot:data-[live-lock=true]:pb-9">
      <span data-time-label={time} className="absolute bottom-0 left-[clamp(56px,var(--time-position),calc(100%-56px))] flex h-8 min-w-20 -translate-x-1/2 items-center justify-center whitespace-nowrap rounded-md bg-studio-tag px-2 font-mono text-studio-action font-medium text-studio-readout"
          style={timePosition(position)}>
          {Number.isInteger(time) ? time.toFixed(1) : Number(time.toFixed(3))} s
      </span>
      <span>{locked ? '已锁定' : live ? '跟随最新' : '末尾'}
        {locked && live && <span className="ml-2">· 落后 {Number(lag.toFixed(3))} s</span>}
      </span>
      {locked && (
        <button data-feedback="press" type="button" onClick={action} aria-label={live ? '恢复跟随' : '跳到末尾'}
          className="min-h-8 shrink-0 rounded px-1 text-studio-action text-studio-readout hover:bg-studio-grid focus-visible:ring-2 focus-visible:ring-studio-trace disabled:opacity-60 motion-safe:transition-colors motion-safe:duration-[120ms]">
          {live ? '恢复跟随' : '跳到末尾'} <span aria-hidden="true">→</span>
        </button>
      )}
    </div>
  );
}

function StreamBoard(props: SampleBoardProps) {
  const { samples, selected } = props;
  const [page, setPage] = useState(0);
  const pageSize = 16;
  const { series, count } = useMemo(() => {
    // 单次读数最多 16 项，整个会话可能多次更换指标。仅为可见页分配完整的时间序列。
    const rows = new Map<string, { metric: PerformanceMetric; values: (number | null)[] } | null>();
    samples.forEach(({ metrics }, index) => {
      for (const metric of metrics ?? []) {
        // 指标可乱序、增减或暂时缺测。不同单位或作用域不能连成同一条线。
        const key = JSON.stringify([metric.id, metric.scope, metric.unit]);
        let row = rows.get(key);
        if (row === undefined) {
          row = Math.floor(rows.size / pageSize) === page
            ? { metric, values: Array<number | null>(samples.length).fill(null) } : null;
          rows.set(key, row);
        }
        if (row) row.values[index] = metric.value;
      }
    });
    const series = [...rows].flatMap(([key, row]) => row ? [{ key, ...row }] : []);
    return { series, count: rows.size };
  }, [samples, page]);
  return (
    <div aria-label="采样数据面板" data-performance-board className="min-w-0 shrink-0 tabular-nums">
      <div data-shared-time-canvas className="[--readings:190px] [--start:var(--studio-compact)] [--end:25px] @min-[940px]/performance:[--readings:240px] @max-[600px]/performance:[--readings:2rem]">
        {count > pageSize && <div className="flex items-center justify-end gap-4 py-2 text-sm">
          <button data-feedback="press" type="button" disabled={!page} onClick={() => setPage(page - 1)}>上一组</button>
          <span>{page + 1} / {Math.ceil(count / pageSize)}</span>
          <button data-feedback="press" type="button" disabled={(page + 1) * pageSize >= count} onClick={() => setPage(page + 1)}>下一组</button>
        </div>}
        {series.map(({ key, metric, values }, index) => {
          const main = index === 0;
          const value = values[selected];
          const scope = metric.scope === 'process' ? '进程' : '设备';
          return (
            <section key={key} aria-label={metric.label} data-stream-metric={metric.id}
              className={main
                ? 'grid grid-cols-[var(--readings)_minmax(0,1fr)] items-center rounded-studio bg-studio-black py-3 pl-(--start) pr-(--end) text-studio-white [--studio-readout:var(--studio-white)] [--studio-scope:var(--studio-black)] [--studio-grid:var(--studio-divider)] [--studio-legend:var(--studio-muted)] [--studio-trace:var(--studio-lime)] [--studio-signal:var(--studio-lime)] [--studio-tag:var(--studio-divider)] @max-[600px]/performance:grid-cols-1'
                : comparisonRow + ' min-h-[110px] border-b border-hairline'}>
              <div className="min-w-0 pr-8 @max-[600px]/performance:flex @max-[600px]/performance:flex-wrap @max-[600px]/performance:items-center @max-[600px]/performance:gap-3">
                <h3 className="truncate text-studio-action" title={metric.id}>{metric.label} · {scope}</h3>
                <div aria-label={metric.label + '当前读数'} className="break-all text-studio-value font-semibold">
                  {value == null ? '—' : Number(value.toPrecision(6))} <span className="text-studio-note">{metric.unit}</span>
                </div>
              </div>
              <div className={main ? '@container/plot min-w-0 @max-[600px]/performance:pl-(--readings)' : 'h-full min-w-0'}>
                {main && <CursorTools {...props} />}
                <MetricPanel {...props} track={main ? 'primary' : 'comparison'} metric={metric.label} values={values} />
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function SampleBoard(props: SampleBoardProps) {
  if (props.samples[0]?.metrics) return <StreamBoard {...props} />;
  return <AndroidBoard {...props} />;
}

function AndroidBoard(props: SampleBoardProps) {
  const { samples, selected, stackNote, session } = props;
  const data = useMemo(() => {
    const fps = samples.map((sample) => fpsValue(sample.fps));
    const values = fps.filter((value) => value !== null);
    const cpu = samples.map((sample) => chartValue(sample.cpu));
    return {
      fps, cpu,
      pss: samples.map((sample) => chartValue(sample.pssKib)),
      rss: samples.map((sample) => chartValue(sample.rssKib)),
      average: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
      minimum: values.length ? values.reduce((low, value) => Math.min(low, value)) : null,
      maximum: values.length ? values.reduce((high, value) => Math.max(high, value)) : null,
      peakCpu: cpu.reduce<number | null>((peak, value) => value === null ? peak : Math.max(peak ?? value, value), null),
    };
  }, [samples]);
  const current = samples[selected];
  if (!current) return (
    <div aria-label="等待采样数据" className="flex min-h-[120px] flex-1 items-center justify-center">
      <p role="status" className="text-studio-action text-muted-foreground">{session?.running ? '正在等待首个样本…' : '尚无采样数据'}</p>
    </div>
  );
  const fps = data.fps[selected] ?? null;
  const cpu = data.cpu[selected] ?? null;
  const pss = data.pss[selected] ?? null;
  const rss = data.rss[selected] ?? null;
  return (
    <div aria-label="采样数据面板" data-performance-board className="min-w-0 shrink-0 tabular-nums">
      <div data-shared-time-canvas className="[--readings:183px] [--start:var(--studio-compact)] [--end:25px] @min-[940px]/performance:[--readings:240px] @min-[940px]/performance:[--start:1.75rem] @min-[940px]/performance:[--end:28px] @max-[600px]/performance:[--readings:2rem] @max-[600px]/performance:[--end:20px]">
        <section aria-label="帧率主波形" className="grid min-h-[275px] grid-cols-[var(--readings)_minmax(0,1fr)] rounded-studio bg-studio-scope pl-(--start) pr-(--end) text-studio-readout [--studio-scope:var(--studio-black)] [--studio-grid:var(--studio-divider)] [--studio-readout:var(--studio-white)] [--studio-legend:var(--studio-muted)] [--studio-trace:var(--studio-lime)] [--studio-signal:var(--studio-lime)] [--studio-tag:var(--studio-divider)] @min-[940px]/performance:min-h-[333px] @max-[600px]/performance:grid-cols-1">
          <div className="pt-6 @min-[940px]/performance:pt-8 @max-[600px]/performance:flex @max-[600px]/performance:flex-wrap @max-[600px]/performance:items-center @max-[600px]/performance:gap-3">
            <h3 className="text-studio-action font-medium @min-[940px]/performance:text-studio-section">帧率　/　FPS</h3>
            <div aria-label="帧率当前读数" data-long={fps !== null && fps >= 99.95}
              className="mt-2 text-studio-display font-semibold tracking-tight text-studio-readout data-[long=true]:text-[40px] @min-[940px]/performance:mt-6 @min-[940px]/performance:text-studio-hero @min-[940px]/performance:data-[long=true]:text-[54px] @max-[600px]/performance:mt-0">
              {fixed(fps)}
            </div>
            <dl className="mt-4 grid w-fit grid-cols-[auto_auto] gap-x-4 gap-y-2 text-studio-note text-studio-legend @min-[940px]/performance:mt-5 @min-[940px]/performance:gap-y-3 @min-[940px]/performance:text-studio-action @max-[600px]/performance:mt-0 @max-[600px]/performance:flex @max-[600px]/performance:flex-wrap @max-[600px]/performance:gap-2">
              <dt>平均</dt><dd>{fixed(data.average)}</dd>
              <dt>最低</dt><dd>{fixed(data.minimum)}</dd>
              <dt>峰值</dt><dd>{fixed(data.maximum)}</dd>
            </dl>
          </div>
          <div className="@container/plot min-w-0 pt-[8px] @min-[940px]/performance:pt-[12px] @max-[600px]/performance:pl-(--readings)">
            <CursorTools {...props} />
            <MetricPanel {...props} track="primary" metric="帧率" values={data.fps} />
          </div>
        </section>
        <section aria-label="同步对照轨" className="bg-card text-ink">
          <div className={`${comparisonRow} min-h-[102px] border-b border-hairline @min-[940px]/performance:min-h-[110px]`}>
            <div title={`应用 CPU · 峰值 ${fixed(data.peakCpu, 0, '%')}`} className="flex flex-col gap-1 @max-[600px]/performance:flex-row @max-[600px]/performance:items-center">
              <div className="flex items-center gap-2 text-studio-action text-muted-foreground">CPU <span aria-hidden className="w-5 border-t-2 border-studio-series-cpu" /></div>
              <div aria-label="CPU当前读数" className="text-studio-value font-semibold @min-[940px]/performance:text-[34px]">{fixed(cpu, 0, '%')}</div>
            </div>
            <MetricPanel {...props} track="comparison" metric="CPU" values={data.cpu} />
          </div>
          <div className={`${comparisonRow} min-h-[110px] @min-[940px]/performance:min-h-[120px]`}>
            <div className="flex flex-wrap items-end gap-x-2 @min-[940px]/performance:gap-x-7">
              <div>
                <div className="flex items-center gap-2 text-studio-action text-muted-foreground">PSS / GB <span aria-hidden className="w-4 border-t-2 border-studio-series-pss" /></div>
                <div aria-label="PSS当前读数" className="mt-1 text-studio-value font-semibold @min-[940px]/performance:text-[34px]">{memory(pss)}</div>
              </div>
              <div aria-label="RSS当前读数" className="mb-1 flex items-center gap-1 font-mono text-studio-meta text-ink"><span aria-hidden className="w-4 border-t-2 border-dashed border-studio-series-rss" />RSS {memory(rss)}</div>
            </div>
            <MetricPanel {...props} track="memory" metric="内存" values={data.pss} secondary={data.rss} />
          </div>
        </section>
        {(!session || samples.some((sample) => sample.frameUrl)) && <FrameStrip {...props} />}
      </div>
      {!session && <StackSection sample={current} selected={selected} note={stackNote} />}
      {current.frameNote && <p className="text-studio-meta text-muted-foreground">{current.frameNote}</p>}
    </div>
  );
}
