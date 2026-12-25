import { controlProps, type ControlAttributes } from '../../../plugins/business-kit/src/react/control.ts';
import type { ComponentProps } from 'react';
import { Slot } from 'radix-ui';

/** Radix 控件直接复用样式，保留原本的节点、焦点和 Presence 生命周期。 */
export const feedback = {
  choice: 'transition-[background-color,border-color,color,box-shadow,opacity] duration-150 ease-out enabled:active:opacity-75 motion-reduce:transition-none',
  field: 'transition-[border-color,background-color,box-shadow,color] duration-150 ease-out enabled:hover:not-focus-visible:not-aria-invalid:border-ring/60 motion-reduce:transition-none',
  item: 'transition-colors duration-100 ease-out motion-reduce:transition-none',
  check: 'motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-75 motion-safe:duration-150',
  panel: 'motion-safe:data-[state=active]:animate-in motion-safe:fade-in motion-safe:duration-150',
};

/** 无外观的操作控件。保留原生 type 默认值，asChild 不增加 DOM 层。 */
export function Pressable({ asChild = false, ...props }: ComponentProps<'button'> & ControlAttributes & { asChild?: boolean }) {
  const Component = asChild ? Slot.Root : 'button';
  return <Component data-feedback="press" {...props}
    {...controlProps(props, props['aria-label'] ?? props.children)} />;
}
