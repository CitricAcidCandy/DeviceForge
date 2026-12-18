import { useEffect, useState, type RefObject } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, MousePointer2 } from 'lucide-react';
import type { MarketplaceEntry } from '../../model/index.ts';
import { MarketplacePreview, previewTheme } from './preview.tsx';
import { useSceneInput, useSceneMotion, type SceneVariables } from './use-scene.ts';

const identity = (entry: MarketplaceEntry) => `${entry.source}:${entry.id}:${entry.version}`;
const palettes = {
  device: { background: '#88C1F8', accent: '#2B3D73', detail: '#FFD372' },
  analysis: { background: '#FFD372', accent: '#F15B40', detail: '#2B3D73' },
  workflow: { background: '#F6B1CF', accent: '#E72F63', detail: '#2B3D73' },
  workspace: { background: '#ACD084', accent: '#195E1C', detail: '#FFD372' },
};
const roundButton = 'grid size-9 shrink-0 place-items-center rounded-full border border-[#243856]/30 bg-white text-[#243856] shadow-[0_3px_0_#243856] transition-[translate,box-shadow] hover:-translate-y-0.5 active:translate-y-1 active:shadow-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#243856] disabled:opacity-35 motion-reduce:transition-none';

export function MarketplaceHero({ entries, onDetail, detailTriggerRef }: {
  entries: readonly MarketplaceEntry[];
  onDetail(entry: MarketplaceEntry, button: HTMLButtonElement): void;
  detailTriggerRef?: ((entry: MarketplaceEntry) => RefObject<HTMLButtonElement | null> | undefined) | undefined;
}) {
  const scenes = entries.slice(0, 6);
  const { position, sceneRef, step, ...pointerHandlers } = useSceneInput(scenes.length);
  const reduced = useSceneMotion();
  const index = scenes.length ? (position % scenes.length + scenes.length) % scenes.length : 0;
  const entry = scenes[index] ?? null;
  const [displayed, setDisplayed] = useState(entry);
  const [demo, setDemo] = useState({ key: '', step: 0 });
  useEffect(() => {
    if (reduced) { setDisplayed(entry); return; }
    const pending = window.setTimeout(() => setDisplayed(entry), 110);
    return () => window.clearTimeout(pending);
  }, [entry, reduced]);
  const palette = palettes[previewTheme(displayed)];
  const entryKey = entry ? identity(entry) : '';
  const demoStep = demo.key === entryKey ? demo.step : 0;
  const orbitCount = scenes.length === 2 ? 4 : Math.max(1, scenes.length);
  const variables: SceneVariables = {
    '--market-backdrop': palette.background,
    '--market-accent': palette.accent,
    '--market-orbit': `${-position * 360 / orbitCount}deg`,
    '--market-tilt': `${position === 0 ? 0 : position % 2 ? -5 : 4}deg`,
  };
  return <section ref={sceneRef} aria-label="资源展示" aria-roledescription="轮播" tabIndex={0}
    style={variables} {...pointerHandlers}
    onKeyDown={(event) => {
      if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault(); step(event.key === 'ArrowRight' ? 1 : -1);
      }
    }}
    className="relative isolate h-[168px] shrink-0 touch-pan-y overflow-hidden rounded-xl bg-[var(--market-backdrop)] text-[#243856] transition-colors duration-500 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[color:var(--primary)] motion-reduce:transition-none @max-[640px]/marketplace:h-[200px]">
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[168px] origin-[50%_450%] rotate-[var(--market-orbit)] opacity-40 transition-transform duration-[950ms] ease-[cubic-bezier(.22,.8,.24,1)] motion-reduce:transition-none">
      {Array.from({ length: orbitCount }, (_, slot) => {
        const scene = scenes[slot % Math.max(1, scenes.length)] ?? null;
        const colors = palettes[previewTheme(scene)];
        const slotVariables: SceneVariables = { '--market-slot': `${slot * 360 / orbitCount}deg`, '--market-decoration': colors.accent, '--market-detail': colors.detail };
        return <div key={slot} style={slotVariables} className="absolute inset-0 origin-[50%_450%] rotate-[var(--market-slot)]">
          <div className="absolute -top-14 -left-26 size-52 -rotate-12 rounded-[30%] border-[24px] border-[var(--market-decoration)]/40 @max-[640px]/marketplace:-left-40" />
          <div className="absolute top-28 left-[28%] h-20 w-32 rotate-12 rounded-xl border-2 border-[#243856]/30 bg-[var(--market-detail)] @max-[640px]/marketplace:hidden">
            <div className="m-3 h-3 w-13 rounded-full bg-white/65" /><div className="m-3 h-px bg-[#243856]/30" />
            <div className="mx-3 flex gap-2"><span className="size-7 rounded-md bg-white/80" /><span className="h-7 w-17 rounded-md bg-white/35" /></div>
          </div>
          <div className="absolute -top-24 -right-14 size-56 rounded-full border-[28px] border-[var(--market-decoration)]/40 @max-[640px]/marketplace:-right-34" />
          <svg viewBox="0 0 220 180" className="absolute right-[30%] -bottom-12 h-28 w-32 -rotate-12 text-[var(--market-decoration)] @max-[640px]/marketplace:hidden">
            <path d="M10 150H70Q95 150 95 125V65Q95 40 120 40H210M140 40V105H210" fill="none" stroke="currentColor" strokeWidth="14" strokeLinecap="round" />
            <circle cx="204" cy="40" r="17" fill="var(--market-detail)" /><circle cx="204" cy="105" r="17" fill="currentColor" />
          </svg>
        </div>;
      })}
    </div>

    <div className="pointer-events-none absolute top-6 left-6 z-10 w-[28%] @max-[640px]/marketplace:top-5 @max-[640px]/marketplace:left-5 @max-[640px]/marketplace:w-[48%]">
      <h2 aria-live="polite" className="text-[24px]! leading-8! font-medium! tracking-tight text-balance break-words @max-[640px]/marketplace:text-[20px]!">
        <span className="block truncate" title={entry?.name}>{entry?.name ?? '工坊新可能'}</span>
      </h2>
      <p className="mt-2 line-clamp-2 text-[12px] leading-5 text-[#243856]/85">{entry?.summary || '查看这个工具的用途与兼容信息。'}</p>
      <span className="mt-3 block text-[10px] text-[#243856]/65">{scenes.length ? `${index + 1} / ${scenes.length}` : '暂无资源'} · 横向拖动切换</span>
    </div>

    <div className="pointer-events-none absolute top-1 left-[48%] z-20 h-40 w-[300px] -translate-x-1/2 @max-[640px]/marketplace:top-0 @max-[640px]/marketplace:right-0 @max-[640px]/marketplace:left-auto @max-[640px]/marketplace:h-32 @max-[640px]/marketplace:w-[52%] @max-[640px]/marketplace:translate-x-0">
      <button type="button" aria-label="试用功能示意" disabled={!entry}
        onClick={() => setDemo({ key: entryKey, step: demoStep + 1 })}
        className="group/subject pointer-events-auto block h-full w-full cursor-pointer rounded-3xl outline-offset-4 transition-transform duration-500 [transform:rotate(var(--market-tilt))] hover:-translate-y-2 focus-visible:outline-2 focus-visible:outline-[#243856] active:translate-y-1 motion-reduce:transform-none motion-reduce:transition-none">
        <MarketplacePreview entry={displayed} demoStep={demoStep} prominent className="h-full w-full drop-shadow-[0_8px_0_#24385612]" />
        <span className="absolute right-2 bottom-1 inline-flex items-center gap-1 rounded-full border border-[#243856]/20 bg-white px-2 py-1 text-[10px] text-[#243856] shadow-[0_2px_0_#243856] transition-transform group-hover/subject:-translate-y-1 motion-reduce:transition-none"><MousePointer2 className="size-3" />试用示意</span>
      </button>
    </div>

    <div className="absolute top-12 right-5 z-30 flex w-[34%] min-w-0 flex-col items-center gap-3 @max-[640px]/marketplace:inset-x-4 @max-[640px]/marketplace:top-auto @max-[640px]/marketplace:bottom-4 @max-[640px]/marketplace:w-auto">
      <div className="flex w-full min-w-0 items-center justify-center gap-3 @max-[640px]/marketplace:gap-2">
        <button type="button" aria-label="上一项资源" disabled={scenes.length < 2} onClick={() => step(-1)} className={roundButton}><ArrowLeft className="size-4" /></button>
        {entry && <button type="button" ref={detailTriggerRef?.(entry)} aria-label={`查看展示资源 ${entry.name} 详情`} onClick={(event) => onDetail(entry, event.currentTarget)}
          className="inline-flex min-w-0 max-w-[60%] items-center gap-2 rounded-full border border-[#243856]/30 bg-[var(--market-accent)] px-4 py-2 text-[12px] font-medium text-white shadow-[0_3px_0_#243856] transition-[translate,box-shadow,background-color] duration-300 hover:-translate-y-0.5 active:translate-y-1 active:shadow-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#243856] motion-reduce:transition-none">
          <span className="truncate">{entry.name}</span><ArrowUpRight className="size-4 shrink-0" />
        </button>}
        <button type="button" aria-label="下一项资源" disabled={scenes.length < 2} onClick={() => step(1)} className={roundButton}><ArrowRight className="size-4" /></button>
      </div>
      <p role="status" aria-label="功能示意结果" className={demoStep ? 'text-[10px] text-[#243856]/75' : 'sr-only'}>{demoStep ? `已响应 ${demoStep} 次演示操作。` : '本地功能示意，尚未操作。'}</p>
    </div>
  </section>;
}
