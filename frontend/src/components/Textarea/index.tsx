import { controlProps, type ControlAttributes } from '../../../plugins/business-kit/src/react/control.ts';
import * as React from 'react';
import { cn } from '../../utils/classnames.ts';
import { feedback } from '../Pressable/index.tsx';

function Textarea({ className, ...props }: React.ComponentProps<'textarea'> & ControlAttributes) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        feedback.field,
        'flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-card px-3 py-2 text-studio-action outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:bg-input/30 dark:aria-invalid:ring-destructive/40',
        className,
      )}
      {...props}
      {...controlProps(props, props['aria-label'])}
    />
  );
}

export { Textarea };
