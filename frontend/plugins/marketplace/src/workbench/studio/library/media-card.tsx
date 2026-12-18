import type { ComponentProps, ReactNode } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';

interface MediaCardProps extends Omit<ComponentProps<'article'>, 'title'> {
  media: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  metadata?: ReactNode;
  actions: ReactNode;
  notice?: ReactNode;
}

// 来源：HyperUI Blog Cards 2；保留上媒体、下身份与用途的完整关系。
export function MediaCard({ media, title, description, metadata, actions, notice, className, ...props }: MediaCardProps) {
  return <article className={hostUi().cn('group min-w-0', className)} {...props}>
    {media}
    <div className="min-w-0 px-4 pt-4">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <h3 className="min-w-0 flex-1 text-lg leading-[27px] font-medium text-foreground">{title}</h3>
        <div className="-mt-1 shrink-0">{actions}</div>
      </div>
      {description && <p className="mt-1 line-clamp-2 text-[13px] leading-5 text-muted-foreground">{description}</p>}
      {metadata && <p className="mt-1 text-[12px] leading-4 text-muted-foreground">{metadata}</p>}
      {notice}
    </div>
  </article>;
}
