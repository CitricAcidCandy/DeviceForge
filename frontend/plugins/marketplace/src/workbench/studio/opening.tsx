import type { ReactNode } from 'react';

export function StudioEntrance({ pending, active = true, children }: { pending: boolean; active?: boolean; children: ReactNode }) {
  return <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" aria-busy={active && pending || undefined} data-studio-entrance={pending ? 'waiting' : 'done'}>
    {children}
  </div>;
}
