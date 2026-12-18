import type { ComponentProps } from 'react';
import { Avatar as AvatarPrimitive } from 'radix-ui';
import { hostUi } from '@deviceforge/plugin-sdk';

export function Avatar({ className, ...props }: ComponentProps<typeof AvatarPrimitive.Root>) {
  return <AvatarPrimitive.Root data-slot="avatar" data-size="default" className={hostUi().cn(
    'group/avatar relative flex size-8 shrink-0 overflow-hidden rounded-full select-none', className,
  )} {...props} />;
}

export function AvatarFallback({ className, ...props }: ComponentProps<typeof AvatarPrimitive.Fallback>) {
  return <AvatarPrimitive.Fallback data-slot="avatar-fallback" className={hostUi().cn(
    'flex size-full items-center justify-center rounded-full bg-muted text-sm text-muted-foreground', className,
  )} {...props} />;
}
