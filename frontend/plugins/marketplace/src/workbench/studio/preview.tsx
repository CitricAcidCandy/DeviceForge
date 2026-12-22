import { useRef, type Ref } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import { Archive, FileSliders, Package, Wrench } from 'lucide-react';
import type { MarketplaceEntry } from '../../model/index.ts';
import { resourceKey } from './identity.ts';
import { useStudioCoverHandoff } from './cover-transition.tsx';
export interface StudioPreviewProps {
  entry: MarketplaceEntry;
  usage?: 'catalogue' | 'inspector';
  compact?: boolean;
  className?: string;
  triggerRef?: Ref<HTMLButtonElement> | undefined;
  onOpen?: ((button: HTMLButtonElement) => void) | undefined;
}

export function StudioPreview({ entry, usage = 'catalogue', compact = false, className, triggerRef, onOpen }: StudioPreviewProps) {
  const { Button } = hostUi();
  const key = resourceKey(entry);
  const root = useRef<HTMLDivElement>(null);
  useStudioCoverHandoff(entry, usage, root);
  const Icon = entry.kind === 'tool' ? Wrench : entry.kind === 'config' ? FileSliders : entry.kind === 'distribution' ? Archive : Package;
  const visual = <span data-marketplace-default-icon className={hostUi().cn('grid size-full place-items-center', usage === 'inspector' && 'mx-auto size-12 rounded-lg bg-card text-card-foreground')}><Icon aria-hidden="true" className={compact && usage !== 'inspector' ? 'size-5' : 'size-8'} /></span>;
  return <div ref={root} data-studio-cover="identity" data-studio-cover-key={key} data-cover-usage={usage}
    data-cover-framing={compact ? 'thumbnail' : 'feature'} data-marketplace-media="default"
    className={hostUi().cn('relative shrink-0 overflow-hidden rounded-xl bg-muted text-muted-foreground', compact ? usage === 'inspector' ? 'size-12' : 'size-10' : usage === 'catalogue' ? 'aspect-[89/18] w-full' : 'aspect-[8/5] w-full', className)}>
    {onOpen ? <Button type="button" ref={triggerRef} variant="ghost" aria-label={`打开 ${entry.name} 详情`} onClick={(event) => onOpen(event.currentTarget)}
      className="relative size-full rounded-xl p-0">
      {visual}
    </Button> : <div role="img" aria-label={`${entry.name} 默认图标`} className="relative grid size-full place-items-center">{visual}</div>}
  </div>;
}
