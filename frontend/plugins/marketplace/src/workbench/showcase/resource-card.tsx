import type { ReactNode, Ref } from 'react';
import { Package, Puzzle, SlidersHorizontal, Wrench } from 'lucide-react';
import type { MarketplaceEntry } from '../../model/index.ts';
import { MarketplaceCardPreview } from './card-preview.tsx';

const icons = { plugin: Puzzle, tool: Wrench, config: SlidersHorizontal, distribution: Package, resource: Package };
const platformNames: Record<string, string> = { windows: 'Windows', linux: 'Linux', macos: 'macOS', android: 'Android', ios: 'iOS', web: '浏览器' };
const comparableText = (value: string) => value.normalize('NFKC').replace(/[\s_\-·]/gu, '').toLocaleLowerCase();

export function MarketplaceResourceCard({
  entry, installedTab, installedVersion, detailTriggerRef, previewTriggerRef, onDetail, onPreviewDetail,
  state, notices, actions,
}: {
  entry: MarketplaceEntry;
  installedTab: boolean;
  installedVersion?: string | undefined;
  detailTriggerRef?: Ref<HTMLButtonElement> | undefined;
  previewTriggerRef?: Ref<HTMLButtonElement> | undefined;
  onDetail(button: HTMLButtonElement): void;
  onPreviewDetail(button: HTMLButtonElement): void;
  state: ReactNode;
  notices: ReactNode;
  actions: ReactNode;
}) {
  const Icon = icons[entry.kind];
  const summary = entry.summary.trim();
  const showSummary = summary && comparableText(summary) !== comparableText(entry.name);
  const compatibility = entry.platforms.map((platform) => platformNames[platform.toLowerCase()] ?? platform).join(' / ');
  return <article data-marketplace-resource className={`marketplace-card group min-w-0 overflow-hidden rounded-2xl border border-[color:var(--hairline)] bg-[color:var(--card)] ${installedTab ? 'px-5 py-4' : ''}`}>
    {!installedTab && <MarketplaceCardPreview entry={entry} triggerRef={previewTriggerRef} onDetail={onPreviewDetail} />}
    <div className={installedTab ? 'flex min-w-0 flex-wrap items-center gap-x-5 gap-y-3' : 'flex min-w-0 items-start gap-3 px-4 pt-4'}>
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#F0EBFF] text-[#6C4CF5]"><Icon className="size-4" /></span>
        <div className="min-w-0 flex-1">
          <button ref={detailTriggerRef} type="button" aria-label={`查看 ${entry.name} 详情`} onClick={(event) => onDetail(event.currentTarget)}
            className="block w-full rounded-sm text-left text-[15px] leading-6 font-medium break-words text-[color:var(--text-strong)] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6C4CF5]">
            <span className="line-clamp-2">{entry.name}</span>
          </button>
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px] leading-4 text-[color:var(--text-muted)] empty:hidden">
            {installedTab && installedVersion && <span>v{installedVersion}</span>}
            {compatibility && <span>{compatibility}</span>}
            {state}
          </div>
        </div>
      </div>
      <div className={`flex shrink-0 flex-wrap items-center justify-end gap-2 ${installedTab ? 'max-w-full' : 'max-w-[42%]'}`}>{actions}</div>
    </div>
    {showSummary && <p className={`line-clamp-2 text-[12px] leading-5 text-[color:var(--text-muted)] ${installedTab ? 'mt-2' : 'px-4 pt-3'}`}>{summary}</p>}
    <div className={`empty:hidden [&>p]:text-[12px] [&>p]:leading-5 [&>p]:text-[color:var(--warning)] ${installedTab ? 'mt-2' : 'px-4 pt-3'}`}>{notices}</div>
    {!installedTab && <div aria-hidden="true" className="h-4" />}
  </article>;
}
