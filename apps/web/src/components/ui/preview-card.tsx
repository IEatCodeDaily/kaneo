"use client";

import {
  HoverCardContent,
  HoverCard as HoverCardRoot,
  HoverCardTrigger as HoverCardTriggerPart,
} from "@ui-sdk/react/hover-card";
import * as React from "react";

import { renderWithSlot } from "@/components/ui/render-element";
import { cn } from "@/lib/cn";

function PreviewCard({
  closeDelay,
  openDelay,
  onOpenChange,
  ...props
}: Omit<React.ComponentProps<typeof HoverCardRoot>, "delay"> & {
  openDelay?: number;
}) {
  return (
    <HoverCardRoot
      closeDelay={closeDelay}
      delay={openDelay}
      onOpenChange={(open, details) => {
        // Base UI menus were modal with a backdrop over the page, trigger
        // included, so no preview could open beside one. The SDK's modal menu
        // inerts everything except its own trigger (keepTrigger), and a card
        // that is both the context-menu trigger and the preview trigger stays
        // hoverable: the menu opens under the pointer, the pointer re-enters
        // the card, and the preview opens ~150ms later.
        // The selector is page-global ON PURPOSE and assumes modal menus
        // (Menu/ContextMenu default modal=true, no caller overrides it): under
        // a modal menu the only hoverable trigger on the page is the menu's
        // own. A non-modal menu would widen this to page-wide suppression.
        // `open &&` matters: only OPENS are refused; an already-open preview
        // still closes on pointer leave while the menu is open.
        if (open && document.querySelector('[role="menu"][data-open]')) {
          details.cancel();
          return;
        }
        onOpenChange?.(open, details);
      }}
      {...props}
    />
  );
}

function PreviewCardTrigger({
  asChild = false,
  children,
  render,
  delay: _delay,
  closeDelay: _closeDelay,
  ...props
}: React.ComponentProps<typeof HoverCardTriggerPart> & {
  asChild?: boolean;
  delay?: number;
  closeDelay?: number;
}) {
  const resolvedRender =
    asChild && React.isValidElement<Record<string, unknown>>(children)
      ? React.cloneElement(children, { "data-slot": "preview-card-trigger" })
      : render;

  return (
    <HoverCardTriggerPart
      data-slot="preview-card-trigger"
      render={resolvedRender}
      {...props}
    >
      {asChild ? undefined : children}
    </HoverCardTriggerPart>
  );
}

function PreviewCardPopup({
  className,
  children,
  align = "center",
  side = "top",
  sideOffset = 4,
  collisionPadding = 5,
  anchor,
  render,
  ...props
}: React.ComponentProps<typeof HoverCardContent>) {
  return (
    <HoverCardContent
      align={align}
      anchor={anchor}
      className={cn(
        "relative z-50 flex w-64 origin-(--transform-origin) text-balance rounded-lg border bg-popover not-dark:bg-clip-padding p-4 text-popover-foreground text-sm shadow-lg/5 transition-[scale,opacity] before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
        className,
      )}
      data-slot="preview-card-content"
      render={renderWithSlot("preview-card-content", render)}
      side={side}
      collisionPadding={collisionPadding}
      sideOffset={sideOffset}
      {...props}
    >
      {children}
    </HoverCardContent>
  );
}

export {
  PreviewCard as HoverCard,
  PreviewCardPopup as HoverCardContent,
  PreviewCardTrigger as HoverCardTrigger,
};
