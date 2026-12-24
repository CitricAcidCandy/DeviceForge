'use client';

import * as React from 'react';
import { cn } from '../../utils/classnames.ts';
import { Progress as ProgressPrimitive } from 'radix-ui';

function Progress({
  className,
  value,
  max = 100,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root>) {
  const limit = max && Number.isFinite(max) && max > 0 ? max : 100;
  const current = typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, 0), limit) : null;
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      max={limit}
      value={current}
      className={cn('relative h-2 w-full overflow-hidden rounded-full bg-primary/20', className)}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className="h-full bg-primary transition-[width] duration-200 ease-out motion-reduce:transition-none"
        style={{ width: `${((current ?? 0) / limit) * 100}%` }}
      />
    </ProgressPrimitive.Root>
  );
}

export { Progress };
