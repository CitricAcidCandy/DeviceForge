import { useRef } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import { Puzzle } from 'lucide-react';
import type { MarketplaceEntry } from '../../model/index.ts';
import { resourceKey } from './identity.ts';
import { useStudioCoverHandoff } from './cover-transition.tsx';
import { Avatar, AvatarFallback } from './library/avatar.tsx';

export interface StudioCoverProps {
  entry: MarketplaceEntry;
  className?: string | undefined;
  large?: boolean | undefined;
  usage?: 'catalogue' | 'inspector';
}

export function StudioCover({ entry, className, large = false, usage = 'catalogue' }: StudioCoverProps) {
  const cover = useRef<HTMLDivElement>(null);
  useStudioCoverHandoff(entry, usage, cover);
  const initials = Array.from(entry.name.normalize('NFKC').trim().split(/\s+/u)
    .map((part) => Array.from(part)[0] ?? '').join('').toLocaleUpperCase()).slice(0, 2).join('');
  return <div ref={cover} data-studio-cover="avatar" data-studio-cover-key={resourceKey(entry)}
    data-cover-usage={usage} aria-hidden="true" className={hostUi().cn('pointer-events-none shrink-0', className)}>
    <Avatar className={hostUi().cn(large ? 'size-14' : 'size-10', className)}>
      <AvatarFallback data-cover-icon>{initials || <Puzzle className="size-5" />}</AvatarFallback>
    </Avatar>
  </div>;
}
