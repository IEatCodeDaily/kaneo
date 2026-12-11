"use client";

import {
  AlertDialog as AlertDialogPrimitive,
  AlertDialogBackdrop as AlertDialogPrimitiveBackdrop,
  AlertDialogClose as AlertDialogPrimitiveClose,
  AlertDialogContent as AlertDialogPrimitiveContent,
  AlertDialogDescription as AlertDialogPrimitiveDescription,
  AlertDialogTitle as AlertDialogPrimitiveTitle,
  AlertDialogTrigger as AlertDialogPrimitiveTrigger,
} from "@ui-sdk/react/alert-dialog";
import type * as React from "react";
import { overlayBody, overlayFooter } from "@/components/ui/overlay";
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

function AlertDialog({
  container,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive>) {
  return (
    <AlertDialogPrimitive container={overlayContainer(container)} {...props} />
  );
}

function AlertDialogTrigger({
  render,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitiveTrigger>) {
  return (
    <AlertDialogPrimitiveTrigger
      render={renderWithSlotAs(
        "button",
        partSlot(props as Record<string, unknown>, "alert-dialog-trigger"),
        render,
      )}
      {...props}
    />
  );
}

function AlertDialogBackdrop({
  className,
  render,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitiveBackdrop>) {
  return (
    <AlertDialogPrimitiveBackdrop
      className={cn(
        "fixed inset-0 z-50 bg-black/32 backdrop-blur-sm transition-opacity duration-200 ease-out data-ending-style:opacity-0 data-starting-style:opacity-0",
        className,
      )}
      render={renderWithSlot(
        partSlot(props as Record<string, unknown>, "alert-dialog-backdrop"),
        render,
      )}
      {...props}
    />
  );
}

// A confirmation is always the 400px popup: no `className`, no size.
function AlertDialogPopup({
  children,
  render,
  ...props
}: Omit<
  React.ComponentProps<typeof AlertDialogPrimitiveContent>,
  "className" | "children"
> & {
  children?: React.ReactNode;
}) {
  const layer = useOverlayPopupLayer();
  const popupSlot = partSlot(
    props as Record<string, unknown>,
    "alert-dialog-popup",
  );
  if (!layer.ready) {
    return null;
  }
  return (
    <>
      <AlertDialogBackdrop />
      <AlertDialogPrimitiveContent
        render={renderOverlayPopup(popupSlot, render, layer)}
        {...props}
        className="fixed inset-0 z-50 m-auto flex h-fit max-h-[calc(100dvh-2rem)] w-[calc(100dvw-2rem)] min-w-0 max-w-100 scale-[calc(1-0.1*var(--kaneo-dialog-stack))] flex-col rounded-lg border bg-popover not-dark:bg-clip-padding text-popover-foreground opacity-[calc(1-0.1*var(--kaneo-dialog-stack))] shadow-lg/5 outline-none transition-[scale,opacity,translate] duration-200 ease-out will-change-transform [translate:0px_calc((100%_-_100dvh)_/_4_+_8px_-_1.25rem_*_var(--kaneo-dialog-stack)_+_var(--dialog-slide-y,0px))] data-nested:data-ending-style:[--dialog-slide-y:2rem] data-nested:data-starting-style:[--dialog-slide-y:2rem] data-nested-open:origin-top data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[calc(100dvh-3rem)] max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0 max-sm:opacity-[calc(1-min(var(--kaneo-dialog-stack),1))] max-sm:[translate:0px_calc(-1.25rem_*_var(--kaneo-dialog-stack)_+_var(--dialog-slide-y,0px))] max-sm:data-ending-style:[--dialog-slide-y:1rem] max-sm:data-starting-style:[--dialog-slide-y:1rem]"
      >
        <div className={overlayBody} data-slot="alert-dialog-body">
          <OverlayLayerScope node={layer.node} parent={layer.parent}>
            {children}
          </OverlayLayerScope>
        </div>
      </AlertDialogPrimitiveContent>
    </>
  );
}

// The message block: title over description, inset by the body.
function AlertDialogHeader(
  props: Omit<React.ComponentProps<"div">, "className">,
) {
  return (
    <div
      data-slot="alert-dialog-header"
      {...props}
      className="flex flex-col gap-1"
    />
  );
}

function AlertDialogFooter(
  props: Omit<React.ComponentProps<"div">, "className">,
) {
  return (
    <div data-slot="alert-dialog-footer" {...props} className={overlayFooter} />
  );
}

function AlertDialogTitle({
  className,
  render,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitiveTitle>) {
  return (
    <AlertDialogPrimitiveTitle
      className={cn("font-semibold text-sm leading-5", className)}
      render={renderWithSlotAs(
        "h2",
        partSlot(props as Record<string, unknown>, "alert-dialog-title"),
        render,
      )}
      {...props}
    />
  );
}

function AlertDialogDescription({
  className,
  render,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitiveDescription>) {
  return (
    <AlertDialogPrimitiveDescription
      className={cn("text-muted-foreground text-ui", className)}
      render={renderWithSlotAs(
        "p",
        partSlot(props as Record<string, unknown>, "alert-dialog-description"),
        render,
      )}
      {...props}
    />
  );
}

function AlertDialogClose({
  render,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitiveClose>) {
  return (
    <AlertDialogPrimitiveClose
      render={renderWithSlotAs(
        "button",
        partSlot(props as Record<string, unknown>, "alert-dialog-close"),
        render,
      )}
      {...props}
    />
  );
}

export {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogPopup as AlertDialogContent,
  AlertDialogTitle,
  AlertDialogTrigger,
};
