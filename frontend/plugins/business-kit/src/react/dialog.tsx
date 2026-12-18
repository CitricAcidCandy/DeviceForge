'use client';

import * as React from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
const cn: ReturnType<typeof hostUi>['cn'] = (...inputs) => hostUi().cn(...inputs);
import { XIcon } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';

const Button: ReturnType<typeof hostUi>['Button'] = (props) => { const Component = hostUi().Button; return <Component {...props} />; };

function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger({ ...props }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        'fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-[3px] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0',
        className,
      )}
      {...props}
    />
  );
}

type DialogContentProps = React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean;
};
type PortalContentHook = NonNullable<ReturnType<typeof hostUi>['usePortalContentRef']>;

function DialogContent(props: DialogContentProps) {
  // 单次挂载固定可选能力；旧宿主不调用额外Hook，原ref与弹层行为保持兼容。
  const [useContentRef] = React.useState(() => hostUi().usePortalContentRef);
  return useContentRef
    ? <OwnedDialogContent {...props} useContentRef={useContentRef} />
    : <DialogContentBody {...props} />;
}

function OwnedDialogContent({
  useContentRef, ref, ...props
}: DialogContentProps & { readonly useContentRef: PortalContentHook }) {
  const contentRef = useContentRef(ref);
  return <DialogContentBody {...props} ref={contentRef} />;
}

function DialogContentBody({
  className,
  children,
  showCloseButton = true,
  ...props
}: DialogContentProps) {
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          '@container fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-auto rounded-studio border bg-surface-elevated p-6 shadow-pop outline-none motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150 sm:max-w-lg',
          '@max-[768px]:[:where(&_button)]:min-h-[44px] @max-[768px]:[:where(&_[data-slot=input])]:min-h-[44px] @max-[768px]:[:where(&_[data-slot=select-trigger])]:min-h-[44px]',
          '@max-[768px]:[:where(&_[data-slot=dialog-close])]:min-w-[44px] @max-[768px]:[:where(&_[data-slot=dialog-close])]:min-h-[44px] @max-[768px]:[:where(&_[data-slot=dialog-close])]:inline-flex @max-[768px]:[:where(&_[data-slot=dialog-close])]:items-center @max-[768px]:[:where(&_[data-slot=dialog-close])]:justify-center',
          '@max-[768px]:[:where(&_[data-slot=dialog-header])]:[--dialog-header-padding-right:36px]',
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            className="absolute top-3 right-3 grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none [&_svg]:size-4"
          >
            <XIcon />
            <span className="sr-only">关闭</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn('flex flex-col gap-2 pr-[var(--dialog-header-padding-right,0px)] text-center sm:text-left', className)}
      {...props}
    />
  );
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<'div'> & {
  showCloseButton?: boolean;
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">关闭</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  );
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn('text-[17px] leading-none font-semibold', className)}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn('text-sm text-muted-foreground', className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};
