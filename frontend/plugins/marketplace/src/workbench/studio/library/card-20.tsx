import type { ComponentProps, ReactNode } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import { Card, CardContent } from './card.tsx';

export interface TestimonialCardProps extends ComponentProps<'div'> {
  name: string;
  role: string;
  review?: string;
  avatar: ReactNode;
  brand: ReactNode;
  notice?: ReactNode;
  detailButton: ComponentProps<'button'>;
}

export function TestimonialCard({ name, role, review, avatar, brand, notice, detailButton, className, ...props }: TestimonialCardProps) {
  return <Card className={hostUi().cn('max-w-92 w-full mx-auto p-8 rounded-3xl ring-0 border', className)} {...props}>
    <CardContent className="flex flex-col gap-10 p-0">
      <div className="flex flex-col gap-6">
        <button type="button" {...detailButton} className={hostUi().cn('flex min-w-0 items-center gap-4 text-left', detailButton.className)}>
          {avatar}
          <div data-cover-obstacle className="min-w-0">
            <p data-resource-title className="text-lg break-words text-foreground [overflow-wrap:anywhere]">{name}</p>
            <p className="text-sm break-words text-muted-foreground">{role}</p>
          </div>
        </button>
        {review && <p data-cover-obstacle className="text-base break-words text-foreground [overflow-wrap:anywhere]">{review}</p>}
      </div>
      {brand}
      {notice}
    </CardContent>
  </Card>;
}
