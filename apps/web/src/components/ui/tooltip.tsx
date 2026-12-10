"use client";

import {
  TooltipContent as TooltipContentPart,
  Tooltip as TooltipRoot,
  TooltipTrigger as TooltipTriggerPart,
} from "@ui-sdk/react/tooltip";
import * as React from "react";

import { renderWithSlot } from "@/components/ui/render-element";
import { cn } from "@/lib/cn";

const TooltipDelayContext = React.createContext<{
  closeDelay?: number;
  delay?: number;
}>({});

function TooltipProvider({
  children,
  closeDelay,
  delay,
}: {
  children?: React.ReactNode;
  closeDelay?: number;
  delay?: number;
}) {
  const value = React.useMemo(
    () => ({ closeDelay, delay }),
    [closeDelay, delay],
  );
  return (
    <TooltipDelayContext.Provider value={value}>
      {children}
    </TooltipDelayContext.Provider>
  );
}

const TooltipOpenContext = React.createContext<boolean | undefined>(
  undefined,
);

function Tooltip({
  closeDelay,
  delay,
  onOpenChange,
  open: openProp,
  defaultOpen,
  ...props
}: React.ComponentProps<typeof TooltipRoot>) {
  const provider = React.useContext(TooltipDelayContext);
  // Base UI's trigger carried `data-popup-open` while open; consumer CSS was
  // renamed to `data-open` in this wave but the SDK trigger emits no state
  // attribute, so the wrapper owns the state and mirrors it (see F2/F3 of the
  // wave-4 review: table-header fill went dead without it).
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(
    defaultOpen ?? false,
  );
  const open = openProp ?? uncontrolledOpen;
  type OnOpenChange = NonNullable<
    React.ComponentProps<typeof TooltipRoot>["onOpenChange"]
  >;
  const handleOpenChange: OnOpenChange = (next, details) => {
    if (openProp === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next, details);
  };
  const managedProps: React.ComponentProps<typeof TooltipRoot> =
    openProp === undefined
      ? { open: uncontrolledOpen, onOpenChange: handleOpenChange, defaultOpen }
      : { open: openProp, onOpenChange };
  return (
    <TooltipOpenContext.Provider value={open}>
      <TooltipRoot
        closeDelay={closeDelay ?? provider.closeDelay}
        delay={delay ?? provider.delay}
        {...managedProps}
        {...props}
      />
    </TooltipOpenContext.Provider>
  );
}

function TooltipTrigger({
  asChild = false,
  children,
  render,
  ...props
}: React.ComponentProps<typeof TooltipTriggerPart> & { asChild?: boolean }) {
  const resolvedRender =
    asChild && React.isValidElement(children) ? children : render;

  const open = React.useContext(TooltipOpenContext);
  return (
    <TooltipTriggerPart
      data-open={open ? "" : undefined}
      data-slot="tooltip-trigger"
      render={resolvedRender}
      {...props}
    >
      {asChild ? undefined : children}
    </TooltipTriggerPart>
  );
}

function TooltipPopup({
  className,
  align = "center",
  sideOffset = 4,
  side = "top",
  anchor,
  children,
  render,
  ...props
}: React.ComponentProps<typeof TooltipContentPart>) {
  return (
    <TooltipContentPart
      align={align}
      anchor={anchor}
      className={cn(
        "relative z-50 flex h-(--popup-height,auto) w-(--popup-width,auto) origin-(--transform-origin) text-balance rounded-md border bg-popover not-dark:bg-clip-padding text-popover-foreground text-xs shadow-md/5 transition-[width,height,scale,opacity] before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-md)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 data-instant:duration-0 dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
        className,
      )}
      data-slot="tooltip-popup"
      render={renderWithSlot("tooltip-popup", render)}
      side={side}
      sideOffset={sideOffset}
      {...props}
    >
      <div
        className="relative size-full overflow-clip px-(--viewport-inline-padding) py-1 [--viewport-inline-padding:--spacing(2)]"
        data-slot="tooltip-viewport"
      >
        {children as React.ReactNode}
      </div>
    </TooltipContentPart>
  );
}

export {
  Tooltip,
  TooltipPopup,
  TooltipPopup as TooltipContent,
  TooltipProvider,
  TooltipTrigger,
};
