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

function Tooltip({
  closeDelay,
  delay,
  ...props
}: React.ComponentProps<typeof TooltipRoot>) {
  const provider = React.useContext(TooltipDelayContext);
  return (
    <TooltipRoot
      closeDelay={closeDelay ?? provider.closeDelay}
      delay={delay ?? provider.delay}
      {...props}
    />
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

  return (
    <TooltipTriggerPart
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
