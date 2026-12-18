import { useId, type Ref } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { MarketplaceEntry } from '../../model/index.ts';
import { MarketplacePreview, previewTheme } from './preview.tsx';

export function MarketplaceCardPreview({ entry, onDetail, triggerRef }: {
  entry: MarketplaceEntry;
  onDetail(button: HTMLButtonElement): void;
  triggerRef?: Ref<HTMLButtonElement> | undefined;
}) {
  const mask = useId().replaceAll(':', '');
  const theme = previewTheme(entry);
  const backdrop = theme === 'analysis' ? '#FFD372' : theme === 'workflow' ? '#F6B1CF' : theme === 'device' ? '#88C1F8' : '#ACD084';
  return <button ref={triggerRef} type="button" aria-label={`查看预览中的 ${entry.name} 详情`} onClick={(event) => onDetail(event.currentTarget)}
    className="relative block h-28 w-full shrink-0 overflow-hidden text-left outline-offset-[-4px] focus-visible:outline-2 focus-visible:outline-[#2B3D73]">
    <MarketplacePreview entry={entry} caption={false} className="h-full w-full" />
    <svg aria-hidden="true" viewBox="0 0 560 344" className="pointer-events-none absolute inset-0 h-full w-full">
      <defs><mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width="560" height="344">
        {[{ left: 80, top: 60 }, { left: 480, top: 150 }, { left: 220, top: 300 }].map(({ left, top }) => <circle key={left} cx={left} cy={top} r="0" fill="white"
          className="[r:0px] transition-[r] duration-500 ease-out group-hover:[r:330px] group-focus-within:[r:330px] motion-reduce:transition-none" />)}
      </mask></defs>
      <g mask={`url(#${mask})`}>
        <rect width="560" height="344" fill={backdrop} />
        <path d="M355 312L455 50M422 330L520 70" stroke="#2B3D73" strokeWidth="52" opacity=".1" />
        <foreignObject x="26" y="30" width="490" height="230">
          <div className="flex h-full flex-col justify-center text-[#243856]">
            <p className="text-[17px] leading-7">{entry.name}</p>
            <p className="mt-4 line-clamp-3 max-w-[380px] text-[25px] leading-[1.5]">{entry.summary || '查看这个工具的说明与兼容信息。'}</p>
          </div>
        </foreignObject>
      </g>
    </svg>
    <span aria-hidden="true" className="absolute top-2 left-3 text-[9px] tracking-wider text-[#243856]/60">功能示意</span>
    <span aria-hidden="true" className="absolute right-3 bottom-2 flex translate-y-0.5 items-center gap-1 rounded-full bg-white/90 px-2.5 py-1.5 text-[10px] text-[#243856] transition-transform duration-300 group-hover:translate-y-0 group-focus-within:translate-y-0 motion-reduce:transition-none">查看详情<ArrowUpRight className="size-3" /></span>
  </button>;
}
