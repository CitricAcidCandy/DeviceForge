import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSceneMotion, type SceneVariables } from './use-scene.ts';

export function MarketplaceOpening({ pending, children, visible = true }: { pending: boolean; children: ReactNode; visible?: boolean }) {
  const requested = useRef(false);
  const entered = useRef(false);
  const [revealing, setRevealing] = useState(false);
  const reduced = useSceneMotion();
  useEffect(() => {
    if (pending) requested.current = true;
    else if (requested.current && !entered.current) {
      entered.current = true;
      if (!reduced) setRevealing(true);
    }
  }, [pending, reduced]);
  useEffect(() => {
    if (!revealing) return;
    const end = window.setTimeout(() => setRevealing(false), 520);
    return () => window.clearTimeout(end);
  }, [revealing]);
  return <div hidden={!visible} className="relative shrink-0 overflow-hidden rounded-xl" data-marketplace-opening>
    {pending ? <div role="status" aria-label="正在加载市场资源" className="flex h-[168px] items-center justify-between gap-4 rounded-xl border border-[color:var(--hairline)] bg-[#F5F2FF] px-6 @max-[640px]/marketplace:h-[200px]">
      <div className="min-w-0">
        <p className="flex text-[18px] font-medium text-[#2B3D73]" aria-hidden="true">{[...'资源正在就位'].map((character, index) => {
          const variables: SceneVariables = { '--market-delay': `${index * 90}ms` };
          return <span key={index} style={variables} className="inline-block animate-pulse [animation-delay:var(--market-delay)] motion-reduce:animate-none">{character}</span>;
        })}</p>
        <span className="sr-only">正在加载市场资源</span>
        <div aria-hidden="true" className="mt-3 h-1 w-36 overflow-hidden rounded-full bg-[#6C4CF5]/10"><div className="h-full w-2/3 origin-left animate-pulse rounded-full bg-[#6C4CF5] motion-reduce:animate-none" /></div>
      </div>
      <div aria-hidden="true" className="relative h-24 w-44 shrink-0 animate-pulse rounded-lg border border-[#6C4CF5]/20 bg-white/80 motion-reduce:animate-none @max-[640px]/marketplace:w-28"><div className="h-5 border-b border-[#6C4CF5]/10" /><div className="mx-auto mt-3 h-11 w-8 rounded-md bg-[#6C4CF5]/20" /></div>
      <div aria-hidden="true" className="flex gap-2 @max-[640px]/marketplace:hidden"><span className="size-8 animate-pulse rounded-full bg-white motion-reduce:animate-none" /><span className="h-8 w-28 animate-pulse rounded-full bg-[#6C4CF5]/15 motion-reduce:animate-none" /><span className="size-8 animate-pulse rounded-full bg-white motion-reduce:animate-none" /></div>
    </div> : children}
    {revealing && !pending && <div aria-hidden="true" data-marketplace-reveal className="pointer-events-none absolute inset-0 z-40 flex -translate-y-full items-center justify-center rounded-xl bg-[#F5F2FF] opacity-0 transition-[translate,opacity] duration-500 ease-[cubic-bezier(.22,.8,.24,1)] starting:translate-y-0 starting:opacity-100 motion-reduce:hidden">
      <span className="text-[24px] font-medium tracking-[0.2em] text-[#2B3D73]">资源就位</span>
    </div>}
  </div>;
}
