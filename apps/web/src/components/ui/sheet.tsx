"use client";

import {
  Dialog as SheetPrimitive,
  DialogBackdrop as SheetPrimitiveBackdrop,
  DialogClose as SheetPrimitiveClose,
  DialogContent as SheetPrimitiveContent,
  DialogDescription as SheetPrimitiveDescription,
  DialogTitle as SheetPrimitiveTitle,
} from "@ui-sdk/react/dialog";
import { XIcon } from "lucide-react";
import type * as React from "react";
import { Button } from "@/components/ui/button";
import {
  type OverlayInset,
  overlayBody,
  overlayClose,
  overlayFooter,
  overlayHeader,
} from "@/components/ui/overlay";
import {
  OverlayLayerScope,
  overlayContainer,
  renderOverlayPopup,
  useOverlayPopupLayer,
} from "@/components/ui/overlay-layer";
import {
  partSlot,
  renderWithSlot,
  renderWithSlotAs,
} from "@/components/ui/render-element";
import { cn } from "@/lib/cn";
import { i18n } from "@/lib/i18n";

function Sheet({
  closeOnOutsidePress,
  container,
  disablePointerDismissal = false,
  ...props
}: React.ComponentProps<typeof SheetPrimitive> & {
  /** Base UI compatibility: inverted form of `closeOnOutsidePress`. */
  disablePointerDismissal?: boolean;
}) {
  return (
    <SheetPrimitive
      closeOnOutsidePress={closeOnOutsidePress ?? !disablePointerDismissal}
      container={overlayContainer(container)}
      {...props}
    />
  );
}

function SheetClose({
  render,
  ...props
}: React.ComponentProps<typeof SheetPrimitiveClose>) {
  return (
    <SheetPrimitiveClose
      render={renderWithSlotAs(
        "button",
        partSlot(props as Record<string, unknown>, "sheet-close"),
        render,
      )}
      {...props}
    />
  );
}

function SheetBackdrop({
  className,
  render,
  ...props
}: React.ComponentProps<typeof SheetPrimitiveBackdrop>) {
  return (
    <SheetPrimitiveBackdrop
      className={cn(
        "fixed inset-0 z-50 bg-black/32 backdrop-blur-sm transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0",
        className,
      )}
      render={renderWithSlot(
        partSlot(props as Record<string, unknown>, "sheet-backdrop"),
        render,
      )}
      {...props}
    />
  );
}

// sm: 480px row sheet. lg: the ticket drawer. fit: width comes from content.
const sheetSizes = {
  sm: "sm:max-w-120",
  lg: "sm:max-w-md md:max-w-xl lg:max-w-3xl",
  fit: "w-auto",
} as const;

// No `className`: width is `size`, padding is `inset` (see ui/overlay.ts).
function SheetPopup({
  children,
  showCloseButton = true,
  side = "right",
  size = "sm",
  inset = "default",
  render,
  ...props
}: Omit<
  React.ComponentProps<typeof SheetPrimitiveContent>,
  "className" | "children"
> & {
  children?: React.ReactNode;
  showCloseButton?: boolean;
  side?: "right" | "left" | "top" | "bottom";
  size?: keyof typeof sheetSizes;
  inset?: OverlayInset;
}) {
  const horizontal = side === "left" || side === "right";
  const layer = useOverlayPopupLayer();
  const popupSlot = partSlot(props as Record<string, unknown>, "sheet-popup");
  if (!layer.ready) {
    return null;
  }
  return (
    <>
      <SheetBackdrop />
      <SheetPrimitiveContent
        render={renderOverlayPopup(popupSlot, render, layer)}
        {...props}
        className={cn(
          "fixed z-50 flex min-h-0 min-w-0 flex-col bg-popover not-dark:bg-clip-padding text-popover-foreground shadow-lg/5 outline-none transition-[opacity,translate] duration-200 ease-out will-change-transform data-ending-style:opacity-0 data-starting-style:opacity-0",
          side === "bottom" &&
            "inset-x-0 bottom-0 h-fit max-h-[calc(100dvh-3rem)] rounded-t-lg border-t data-ending-style:translate-y-8 data-starting-style:translate-y-8",
          side === "top" &&
            "inset-x-0 top-0 h-fit max-h-[calc(100dvh-3rem)] border-b data-ending-style:-translate-y-8 data-starting-style:-translate-y-8",
          side === "left" &&
            "inset-y-0 left-0 w-full border-e data-ending-style:-translate-x-8 data-starting-style:-translate-x-8",
          side === "right" &&
            "inset-y-0 right-0 w-full border-s data-ending-style:translate-x-8 data-starting-style:translate-x-8",
          horizontal && sheetSizes[size],
        )}
      >
        <div
          className={overlayBody}
          data-close={showCloseButton}
          data-inset={inset}
          data-slot="sheet-body"
        >
          <OverlayLayerScope node={layer.node} parent={layer.parent}>
            {children}
          </OverlayLayerScope>
        </div>
        {showCloseButton && (
          <SheetClose
            aria-label={i18n.t("common:actions.close")}
            className={overlayClose}
            render={<Button size="icon-sm" variant="ghost" />}
          >
            <XIcon />
          </SheetClose>
        )}
      </SheetPrimitiveContent>
    </>
  );
}

function SheetHeader({
  visuallyHidden = false,
  ...props
}: Omit<React.ComponentProps<"div">, "className"> & {
  /** Keep the title for assistive tech, draw no bar. */
  visuallyHidden?: boolean;
}) {
  return (
    <div
      data-slot="sheet-header"
      {...props}
      className={visuallyHidden ? "sr-only" : overlayHeader}
    />
  );
}

function SheetFooter(props: Omit<React.ComponentProps<"div">, "className">) {
  return <div data-slot="sheet-footer" {...props} className={overlayFooter} />;
}

function SheetTitle({
  className,
  render,
  ...props
}: React.ComponentProps<typeof SheetPrimitiveTitle>) {
  return (
    <SheetPrimitiveTitle
      className={cn("font-semibold text-sm leading-5", className)}
      render={renderWithSlotAs(
        "h2",
        partSlot(props as Record<string, unknown>, "sheet-title"),
        render,
      )}
      {...props}
    />
  );
}

function SheetDescription({
  className,
  render,
  ...props
}: React.ComponentProps<typeof SheetPrimitiveDescription>) {
  return (
    <SheetPrimitiveDescription
      className={cn("text-muted-foreground text-ui", className)}
      render={renderWithSlotAs(
        "p",
        partSlot(props as Record<string, unknown>, "sheet-description"),
        render,
      )}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetClose,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetPopup,
  SheetPopup as SheetContent,
  SheetTitle,
};
