import { useMemo, useRef } from 'react';
import { nearestSampleIndex, timelineRatio } from './timeline.ts';
import type { SampleBoardProps } from './types.ts';

interface MetricProps extends SampleBoardProps {
  readonly metric: string;
  readonly track: 'primary' | 'comparison' | 'memory';
  readonly values: readonly (number | null)[];
  readonly secondary?: readonly (number | null)[];
}

const colors = {
  primary: 'text-studio-signal', comparison: 'text-studio-series-cpu', memory: 'text-studio-series-pss', RSS: 'text-studio-series-rss',
};
const ticks = [0, 0.25, 0.5, 0.75, 1];

function waveform({ samples, values, secondary, span, track }: MetricProps) {
  let low = Infinity;
  let high = -Infinity;
  for (const series of [values, secondary]) {
    if (!series) continue;
    for (const value of series) {
      if (value === null) continue;
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
  }
  if (low === Infinity) return null;
  const floor = low === high ? Math.min(low, 0) : low;
  const ceiling = low === high ? Math.max(high, 0) || 1 : high;
  const scale = Number.isFinite(ceiling - floor) ? 1 : 2;
  const ordinate = (value: number) =>
    (1 - (value / scale - floor / scale) / (ceiling / scale - floor / scale)) * 100;
  function line(points: readonly (number | null)[]) {
    const segments: string[] = [];
    const areas: string[] = [];
    let start = 0;
    let end = 0;
    let path = '';
    function finish() {
      if (!path) return;
      segments.push(start === end ? `${path} h0` : path);
      if (track === 'primary') areas.push(`${path} L${end} 100 H${start} Z`);
      path = '';
    }
    points.forEach((value, index) => {
      const sample = samples[index];
      if (!sample || value === null) { finish(); return; }
      end = timelineRatio(sample.t, span) * 1000;
      if (!path) start = end;
      path += `${path ? ' L' : 'M'}${end} ${ordinate(value)}`;
    });
    finish();
    return { segments: segments.join(' '), areas: areas.join(' ') };
  }
  return { floor, ceiling, ordinate, primary: line(values), secondary: secondary && line(secondary) };
}

export function MetricPanel(props: MetricProps) {
  const { samples, span, selected, onSelect, metric, track, values, secondary } = props;
  const chart = useMemo(() => waveform(props), [samples, span, values, secondary, track]);
  const touch = useRef<{ id: number; startX: number; startY: number } | null>(null);
  function pick(node: HTMLElement, clientX: number) {
    const box = node.getBoundingClientRect();
    if (box.width > 0) onSelect(nearestSampleIndex(samples, (clientX - box.left) / box.width * span));
  }
  const time = samples[selected]?.t ?? 0;
  const position = `${timelineRatio(time, span) * 100}%`;
  const main = track === 'primary';
  const primary = values[selected];
  const rss = secondary?.[selected];
  return (
    <div role="slider" tabIndex={0} aria-label={`${metric}采样选择`}
      aria-valuemin={0} aria-valuemax={samples.length - 1} aria-valuenow={selected}
      aria-valuetext={`采样点 ${selected + 1}，${Number(time.toFixed(3))} 秒`}
      aria-keyshortcuts="ArrowLeft ArrowRight Home End" data-metric={metric}
      className={`relative min-w-0 cursor-crosshair touch-pan-y rounded outline-none focus-visible:ring-2 ${main
        ? 'mt-3 focus-visible:ring-studio-signal @min-[940px]/performance:mt-4'
        : 'h-full focus-visible:ring-ring @max-[600px]/performance:ml-(--readings)'}`}
      onKeyDown={(event) => {
        const next = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? selected - 1
          : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? selected + 1
            : event.key === 'Home' ? 0 : event.key === 'End' ? samples.length - 1 : null;
        if (next === null) return;
        event.preventDefault();
        onSelect(Math.max(0, Math.min(next, samples.length - 1)));
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        if (event.pointerType === 'touch') {
          touch.current = event.isPrimary === false ? null : { id: event.pointerId, startX: event.clientX, startY: event.clientY };
          return;
        }
        pick(event.currentTarget, event.clientX);
      }}
      onPointerMove={(event) => {
        const gesture = touch.current;
        if (gesture && event.pointerId === gesture.id && Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > 8)
          touch.current = null;
      }}
      onPointerUp={(event) => {
        const gesture = touch.current;
        if (!gesture || gesture.id !== event.pointerId || event.pointerType !== 'touch') return;
        touch.current = null;
        if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) <= 8)
          pick(event.currentTarget, event.clientX);
      }}
      onPointerCancel={() => { touch.current = null; }}>
      <div aria-hidden className={main ? 'pointer-events-none relative h-[180px] @min-[940px]/performance:h-[219px]' : 'pointer-events-none absolute inset-x-0 inset-y-4'}>
        {ticks.map((tick) => (
          <span key={tick} className="absolute inset-y-0 w-px bg-studio-grid" style={{ left: `${tick * 100}%` }} />
        ))}
        {main && chart ? [0, 0.5, 1].map((tick) => (
          <span key={tick} className="absolute inset-x-0 h-px bg-studio-grid" style={{ top: `${tick * 100}%` }}>
            <span className="absolute right-full -translate-y-1/2 pr-3 font-mono text-studio-meta text-studio-legend @max-[600px]/performance:pr-1">
              {Number((chart.ceiling * (1 - tick) + chart.floor * tick).toFixed(2))}
            </span>
          </span>
        )) : !main && <span className="absolute inset-x-0 top-1/2 h-px bg-studio-grid" />}
        <span data-cursor={time} className={main ? 'absolute -top-3 -bottom-4 w-px bg-studio-trace @min-[940px]/performance:-top-4' : 'absolute -inset-y-4 w-px bg-studio-trace'} style={{ left: position }} />
        {chart ? (
          <>
            <svg data-floor={chart.floor} data-ceiling={chart.ceiling} className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 1000 100" preserveAspectRatio="none" strokeLinecap="round">
              {main && <path d={chart.primary.areas} className="fill-studio-signal/10" />}
              <path d={chart.primary.segments} className={colors[track]} fill="none" stroke="currentColor" strokeWidth={main ? 2.8 : 2.3} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              {chart.secondary && <path d={chart.secondary.segments} className={colors.RSS} fill="none" stroke="currentColor" strokeWidth="1.8" strokeDasharray="7 5" vectorEffect="non-scaling-stroke" />}
            </svg>
            {primary != null && (
              <span className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-studio-trace ${main ? 'size-4 border-[3px] border-studio-scope' : 'size-3.5 border-2 border-card'}`}
                style={{ left: position, top: `${chart.ordinate(primary)}%` }} />
            )}
            {rss != null && <span className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-studio-series-rss bg-card" style={{ left: position, top: `${chart.ordinate(rss)}%` }} />}
          </>
        ) : <span className={main ? 'absolute top-1/3 bg-studio-scope text-studio-legend' : 'absolute top-1/3 bg-card text-muted-foreground'}>无{metric}观测</span>}
      </div>
      {main && (
        <div className="pointer-events-none relative h-[43px] font-mono text-studio-meta text-studio-legend @min-[940px]/performance:h-[54px]" aria-hidden>
          <svg className="absolute inset-x-0 top-2 h-2 w-full" viewBox="0 0 96 8" preserveAspectRatio="none">
            <path d={Array.from({ length: 97 }, (_, index) => `M${index} 0v8`).join('')} stroke="currentColor" strokeOpacity="0.7" vectorEffect="non-scaling-stroke" />
          </svg>
          {(span > 0 ? ticks : [0]).map((tick) => (
            <span key={tick} className="absolute top-5 -translate-x-1/2 whitespace-nowrap odd:hidden last:translate-x-[-75%] first-of-type:translate-x-[-25%] @min-[940px]/performance:top-6 @min-[940px]/performance:odd:block"
              style={{ left: `${tick * 100}%` }}>{Number((span * tick).toFixed(3))} s</span>
          ))}
        </div>
      )}
    </div>
  );
}
