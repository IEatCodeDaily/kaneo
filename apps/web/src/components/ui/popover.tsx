"use client";

import {
  PopoverContent as PopoverContentPart,
  Popover as PopoverRoot,
  PopoverTrigger as PopoverTriggerPart,
} from "@ui-sdk/react/popover";
import * as React from "react";
import { useOverlayPopupSurface } from "@/components/ui/overlay-layer";
import { renderWithSlot } from "@/components/ui/render-element";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/cn";

const Popover = PopoverRoot;

function PopoverTrigger({
  asChild = false,
  nativeButton: _nativeButton = true,
  className,
  children,
  render,
  ...props
}: React.ComponentProps<typeof PopoverTriggerPart> & {
  asChild?: boolean;
  nativeButton?: boolean;
}) {
  const resolvedRender =
    asChild && React.isValidElement(children) ? children : render;

  return (
    <PopoverTriggerPart
      className={className}
      data-slot="popover-trigger"
      render={resolvedRender}
      {...props}
    >
      {asChild ? undefined : children}
    </PopoverTriggerPart>
  );
}

function PopoverPopup({
  children,
  className,
  side = "bottom",
  align = "center",
  sideOffset = 4,
  collisionPadding = 5,
  alignOffset = 0,
  tooltipStyle = false,
  inset = "menu",
  anchor,
  render,
  ...props
}: React.ComponentProps<typeof PopoverContentPart> & {
  inset?: "menu" | "panel";
  tooltipStyle?: boolean;
}) {
  const isMobile = useIsMobile();
  // The SDK content part is the top-layer popover: it wears the positioner
  // slot (the overlay wiring and the render harness anchor on it); the
  // incumbent popup slot stays on the visual box. popupRef reaches the
  // element through renderWithSlot — the SDK drops a wrapper's JSX ref.
  const popupRef = useOverlayPopupSurface();
  return (
    <PopoverContentPart
      align={align}
      alignOffset={alignOffset}
      anchor={anchor}
      className={cn(
        "relative z-50 flex h-(--popup-height,auto) w-(--popup-width,auto) origin-(--transform-origin) overflow-visible p-0 outline-none transition-[width,height,scale,opacity,transform] duration-150 ease-out [--popup-available-height:var(--available-height)] data-starting-style:scale-98 data-starting-style:opacity-0 data-ending-style:scale-98 data-ending-style:opacity-0 data-[side=top]:data-starting-style:translate-y-1 data-[side=bottom]:data-starting-style:-translate-y-1 data-[side=left]:data-starting-style:translate-x-1 data-[side=right]:data-starting-style:-translate-x-1",
        isMobile &&
          "fixed! inset-x-0! bottom-0! top-auto! max-h-[70dvh] w-full! max-w-none!",
      )}
      data-slot="popover-positioner"
      render={renderWithSlot("popover-positioner", render, popupRef)}
      side={side}
      collisionPadding={collisionPadding}
      sideOffset={sideOffset}
      {...props}
    >
      <div
        className={cn(
          "relative flex h-full w-full flex-col overflow-visible rounded-lg border bg-popover not-dark:bg-clip-padding text-popover-foreground shadow-lg/5 before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] has-data-[slot=calendar]:rounded-xl has-data-[slot=calendar]:before:rounded-[calc(var(--radius-xl)-1px)] dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
          tooltipStyle &&
            "w-fit text-balance rounded-md text-xs shadow-md/5 before:rounded-[calc(var(--radius-md)-1px)]",
          className,
          // A caller's width is for the desktop popup; the sheet spans the phone.
          isMobile &&
            "w-full! max-w-none! rounded-b-none rounded-t-lg border-x-0 border-b-0",
        )}
        data-slot="popover-popup"
      >
        <div
          className={cn(
            "relative size-full max-h-(--popup-available-height) overflow-clip not-data-transitioning:overflow-y-auto p-(--viewport-inline-padding) [--viewport-inline-padding:--spacing(1)] has-data-[slot=calendar]:p-2 data-[inset=panel]:[--viewport-inline-padding:--spacing(2)]",
            tooltipStyle && "py-0.5 [--viewport-inline-padding:--spacing(1)]",
          )}
          data-inset={inset}
          data-slot="popover-viewport"
        >
          {children as React.ReactNode}
        </div>
      </div>
    </PopoverContentPart>
  );
}

export {
  Popover,
  PopoverPopup,
  PopoverPopup as PopoverContent,
  PopoverTrigger,
};
