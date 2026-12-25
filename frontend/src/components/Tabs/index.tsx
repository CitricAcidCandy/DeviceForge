import { controlProps, type ControlAttributes } from '../../../plugins/business-kit/src/react/control.ts';
import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { StudioCount, studioSegmentClass } from '../StudioControls/index.tsx';
import { cn } from '../../utils/classnames.ts';
import { feedback } from '../Pressable/index.tsx';
import { Tabs as TabsPrimitive } from 'radix-ui';

function Tabs({
  className,
  orientation = 'horizontal',
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      orientation={orientation}
      className={cn('@container group/tabs flex min-w-0 gap-2 data-[orientation=horizontal]:flex-col', className)}
      {...props}
    />
  );
}

const tabsListVariants = cva(
  'group/tabs-list mb-5 inline-flex h-auto w-fit max-w-full flex-wrap items-center justify-center gap-4 rounded-none border-b border-border p-0 text-muted-foreground @max-[640px]:min-h-11 @max-[640px]:gap-1 group-data-[orientation=vertical]/tabs:flex-col',
  {
    variants: {
      variant: {
        default: 'bg-transparent',
        line: 'bg-transparent',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

function TabsList({
  className,
  variant = 'default',
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List> & VariantProps<typeof tabsListVariants>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      className={cn(tabsListVariants({ variant }), className)}
      {...props}
    />
  );
}

function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        feedback.choice,
        "relative inline-flex h-auto flex-1 items-center justify-center gap-1.5 rounded-none border-0 border-b-2 border-transparent bg-transparent px-[2px] py-[10px] text-sm font-medium whitespace-nowrap text-foreground/60 shadow-none @max-[640px]:min-h-11 @max-[640px]:flex-[1_0_auto] group-data-[orientation=vertical]/tabs:w-full group-data-[orientation=vertical]/tabs:justify-start hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        'data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:shadow-none',
        className,
      )}
      {...props}
    />
  );
}

export function StudioTabsTrigger({ count, children, className, ...props }: React.ComponentProps<typeof TabsTrigger> & ControlAttributes & {
  count?: number; 'data-current'?: boolean;
}) {
  return <TabsTrigger {...props} {...controlProps(props, props['aria-label'] ?? children)} className={cn(studioSegmentClass, '@max-[640px]:min-h-8 @max-[640px]:flex-none', className)}>
    {children}{count !== undefined && <StudioCount active={Boolean(props['data-current'])}>{count}</StudioCount>}
  </TabsTrigger>;
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn('flex-1 outline-none', feedback.panel, className)}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants };
