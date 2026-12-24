import { useRef, type Ref } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import { Archive, Blocks, FileSliders, LayoutDashboard, Package, Palette, Workflow, Wrench } from 'lucide-react';
import type { MarketplaceEntry } from '../../model/index.ts';
import { resourceKey } from './identity.ts';
import { useStudioCoverHandoff } from './cover-transition.tsx';

// 与目录分类一致，缺少分类时使用通用图标。
function previewIdentity(entry: MarketplaceEntry) {
  switch (entry.kind) {
    case 'tool': return { Icon: Wrench, tint: 'bg-[#E3F2F0]' };
    case 'config': return { Icon: FileSliders, tint: 'bg-[#EDEAF9]' };
    case 'distribution': return { Icon: Archive, tint: 'bg-[#F5ECDF]' };
    case 'plugin':
      switch (entry.categories[0]) {
        case 'theme': return { Icon: Palette, tint: 'bg-[#F5ECDF]' };
        case 'ui': return { Icon: LayoutDashboard, tint: 'bg-[#E3F2F0]' };
        case 'integration': return { Icon: Workflow, tint: 'bg-[#EDEAF9]' };
        case 'function': return { Icon: Blocks, tint: 'bg-[#E8EEF8]' };
      }
      break;
  }
  return { Icon: Package, tint: 'bg-studio-action-soft' };
}

export function StudioStack({ entry }: { entry: MarketplaceEntry }) {
  const { Icon } = previewIdentity(entry);
  return <svg aria-hidden="true" viewBox="0 0 144 116" className="pointer-events-none w-[40%] max-w-40 shrink-0 text-studio-black">
    <path d="M0 44 79 0M0 74 133 0M0 104 144 24M30 116 144 53M84 116 144 83M0 13 144 93M0 43 131 116M0 73 77 116M30 0 144 63M84 0 144 33" stroke="#40405F" strokeWidth=".7" fill="none" />
    <path d="M5 89H31L53 77M121 39 136 31H144M111 88 123 95H144M24 24H42L51 29" stroke="#73769D" fill="none" />
    <path d="M27 17h8m-4-4v8m93 58h8m-4-4v8M48 99h6m-3-3v6" stroke="#A8ABCA" fill="none" />
    <path d="M18 88h4v3h-4zM134 29h4v4h-4z" fill="var(--studio-lime)" />
    <path d="M32 76 77 51 122 76 77 102Z" fill="#0D0C22" />
    <path d="M35 69 77 46 119 69V76L77 99 35 76Z" fill="#454667" stroke="#8285A9" />
    <path d="M35 69 77 46 119 69 77 92Z" fill="#272841" stroke="#989CC3" />
    <path d="M42 78 52 83M56 86 60 88" stroke="var(--studio-lime)" strokeWidth="2" />
    <path d="M37 56 77 34 117 56V61L77 83 37 61Z" fill="#90BB40" />
    <path d="M37 56 77 34 117 56 77 78Z" fill="var(--studio-lime)" />
    <path d="M37 56 77 78 117 56" fill="none" stroke="#EAFFBB" />
    <path d="M37 39 77 17 117 39V47L77 69 37 47Z" fill="#A4ABCF" />
    <path d="M77 61 117 39V47L77 69Z" fill="#747BA7" />
    <path d="M37 39 77 17 117 39 77 61Z" fill="#EDF0FF" stroke="#FFFFFF" />
    <g transform="matrix(1.05 .58 -1.05 .58 77 25)"><Icon size={24} strokeWidth={2.3} /></g>
  </svg>;
}

export function StudioStripes() {
  return <span aria-hidden className="mx-0.5 h-3 w-6 shrink-0 -skew-x-[24deg] bg-[repeating-linear-gradient(90deg,currentColor_0_5px,transparent_5px_9px)] text-studio-black" />;
}

function StudioGlyph({ entry, compact, usage, selected }: StudioPreviewProps) {
  const { Icon, tint } = previewIdentity(entry);
  const detail = usage === 'inspector';
  if (selected !== undefined) return <span data-marketplace-default-icon className={`relative grid size-full place-items-center [clip-path:polygon(0_0,calc(100%_-_7px)_0,100%_7px,100%_100%,0_100%)] ${selected ? 'bg-studio-black text-studio-selected' : tint}`}>
    <span aria-hidden className="absolute top-0 right-0 size-[7px] bg-current opacity-15" />
    <Icon aria-hidden strokeWidth={1.8} className="size-5" />
  </span>;
  return <span data-marketplace-default-icon className="relative grid size-full place-items-center">
    {compact && <>
      <span aria-hidden className={detail ? 'absolute top-0 left-0 size-4 border-t-2 border-l-2 border-current' : 'absolute top-0 left-0 size-2 border-t border-l border-current opacity-35'} />
      <span aria-hidden className={detail ? 'absolute right-0 bottom-0 size-4 border-r-2 border-b-2 border-current' : 'absolute right-0 bottom-0 size-2 border-r border-b border-current opacity-35'} />
      {usage === 'inspector' && <span aria-hidden className="absolute top-0 right-0 size-3 bg-studio-lime" />}
    </>}
    <Icon aria-hidden strokeWidth={1.75} className={compact && !detail ? 'size-5' : 'size-7'} />
  </span>;
}

export interface StudioPreviewProps {
  entry: MarketplaceEntry;
  usage?: 'catalogue' | 'inspector';
  compact?: boolean;
  selected?: boolean | undefined;
  className?: string;
  triggerRef?: Ref<HTMLButtonElement> | undefined;
  onOpen?: ((button: HTMLButtonElement) => void) | undefined;
}

export function StudioPreview({ entry, usage = 'catalogue', compact = false, className, triggerRef, onOpen, selected }: StudioPreviewProps) {
  const { Button } = hostUi();
  const key = resourceKey(entry);
  const root = useRef<HTMLDivElement>(null);
  useStudioCoverHandoff(entry, usage, root);
  const detail = usage === 'inspector';
  const visual = <StudioGlyph entry={entry} compact={compact} usage={usage} selected={selected} />;
  return <div ref={root} data-studio-cover="identity" data-studio-cover-key={key} data-cover-usage={usage}
    data-cover-framing={compact ? 'thumbnail' : 'feature'} data-marketplace-media="default"
    className={hostUi().cn('relative shrink-0 overflow-hidden text-studio-black', compact ? detail ? 'size-14' : 'size-8' : 'aspect-[89/18] w-full rounded-xl bg-muted', className)}>
    {onOpen ? <Button type="button" ref={triggerRef} variant="ghost" aria-label={`打开 ${entry.name} 详情`} onClick={(event) => onOpen(event.currentTarget)}
      className="relative size-full rounded-none p-0 focus-visible:ring-inset [&_svg]:shrink-0">
      {visual}
    </Button> : <div role="img" aria-label={`${entry.name} 默认图标`} className="relative grid size-full place-items-center">{visual}</div>}
  </div>;
}
