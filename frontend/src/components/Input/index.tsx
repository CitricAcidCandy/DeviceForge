import { controlProps, type ControlAttributes } from '../../../plugins/business-kit/src/react/control.ts';
import * as React from 'react';
import { cn } from '../../utils/classnames.ts';
import { feedback } from '../Pressable/index.tsx';

function Input({ className, type, ...props }: React.ComponentProps<'input'> & ControlAttributes) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        feedback.field,
        'h-9 w-full min-w-0 rounded-lg border border-input bg-card px-3 py-1 text-studio-action outline-none selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-studio-action file:font-medium file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30',
        'focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25',
        'aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40',
        type === 'file' && 'h-auto py-2',
        className,
      )}
      {...props}
      {...controlProps(props, props['aria-label'])}
    />
  );
}

export { Input };
