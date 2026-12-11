"use client";

import {
  Dialog as DialogPrimitive,
  DialogBackdrop as DialogPrimitiveBackdrop,
  DialogClose as DialogPrimitiveClose,
  DialogContent as DialogPrimitiveContent,
  DialogDescription as DialogPrimitiveDescription,
  DialogTitle as DialogPrimitiveTitle,
  DialogTrigger as DialogPrimitiveTrigger,
} from "@ui-sdk/react/dialog";
import { XIcon } from "lucide-react";
import * as React from "react";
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

function Dialog({
  closeOnOutsidePress,
  container,
  disablePointerDismissal = false,
  ...props
}: React.ComponentProps<typeof DialogPrimitive> & {
  /** Base UI compatibility: inverted form of `closeOnOutsidePress`. */
  disablePointerDismissal?: boolean;
}) {
  return (
    <DialogPrimitive
      closeOnOutsidePress={closeOnOutsidePress ?? !disablePointerDismissal}
      container={overlayContainer(container)}
      {...props}
    />
  );
}

function DialogTrigger({
  asChild = false,
  children,
  render,
  ...props
}: React.ComponentProps<typeof DialogPrimitiveTrigger> & {
  asChild?: boolean;
}) {
  const resolvedRender =
    asChild && React.isValidElement(children) ? children : render;

  return (
    <DialogPrimitiveTrigger
      render={renderWithSlotAs(
        "button",
        partSlot(props as Record<string, unknown>, "dialog-trigger"),
        resolvedRender,
      )}
      {...props}
    >
      {asChild ? undefined : children}
    </DialogPrimitiveTrigger>
  );
}

function DialogClose({
  asChild = false,
  children,
  render,
  ...props
}: React.ComponentProps<typeof DialogPrimitiveClose> & {
  asChild?: boolean;
}) {
  const resolvedRender =
    asChild && React.isValidElement(children) ? children : render;

  return (
    <DialogPrimitiveClose
      render={renderWithSlotAs(
        "button",
        partSlot(props as Record<string, unknown>, "dialog-close"),
        resolvedRender,
      )}
      {...props}
    >
      {asChild ? undefined : children}
    </DialogPrimitiveClose>
  );
}

function DialogBackdrop({
  className,
  render,
  ...props
}: React.ComponentProps<typeof DialogPrimitiveBackdrop>) {
  return (
    <DialogPrimitiveBackdrop
      className={cn(
        "fixed inset-0 z-50 bg-black/32 backdrop-blur-sm transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0",
        className,
      )}
      render={renderWithSlot(
        partSlot(props as Record<string, unknown>, "dialog-backdrop"),
        render,
      )}
      {...props}
    />
  );
}

const dialogSizes = {
  sm: "max-w-100",
  md: "max-w-140",
  lg: "max-w-3xl",
  full: "h-[calc(100dvh-2rem)] max-w-none",
} as const;

const centeredDialogPosition =
  "fixed inset-0 z-50 m-auto h-fit max-h-[calc(100dvh-2rem)] w-[calc(100dvw-2rem)] [translate:0px_calc((100%_-_100dvh)_/_4_+_8px_-_1.25rem_*_var(--kaneo-dialog-stack)_+_var(--dialog-slide-y,0px))]";
const dockedDialogPosition =
  "max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[calc(100dvh-3rem)] max-sm:w-full max-sm:[translate:0px_calc(-1.25rem_*_var(--kaneo-dialog-stack)_+_var(--dialog-slide-y,0px))]";
const dialogMotion =
  "scale-[calc(1-0.1*var(--kaneo-dialog-stack))] opacity-[calc(1-0.1*var(--kaneo-dialog-stack))] transition-[scale,opacity,translate] duration-200 ease-out will-change-transform data-nested:data-ending-style:[--dialog-slide-y:2rem] data-nested:data-starting-style:[--dialog-slide-y:2rem] data-nested-open:origin-top data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0";

// No `className`: width is `size`, padding is `inset`. The popup wraps its
// children in the padded body, so plain content is inset without a wrapper.
function DialogPopup({
  children,
  size = "md",
  inset = "default",
  variant = "default",
  showCloseButton = true,
  render,
  ...props
}: Omit<
  React.ComponentProps<typeof DialogPrimitiveContent>,
  "className" | "children"
> & {
  children?: React.ReactNode;
  size?: keyof typeof dialogSizes;
  inset?: OverlayInset;
  /** `media`: chrome-less lightbox for an image or video. */
  variant?: "default" | "media";
  showCloseButton?: boolean;
}) {
  const media = variant === "media";
  const docked = !media && size !== "full";
  const layer = useOverlayPopupLayer();
  const popupSlot = partSlot(props as Record<string, unknown>, "dialog-popup");
  if (!layer.ready) {
    return null;
  }
  return (
    <>
      <DialogBackdrop />
      <DialogPrimitiveContent
        render={renderOverlayPopup(popupSlot, render, layer)}
        {...props}
        className={cn(
          centeredDialogPosition,
          "flex min-h-0 min-w-0 flex-col outline-none",
          dialogMotion,
          media
            ? "max-w-6xl"
            : "rounded-lg border bg-popover not-dark:bg-clip-padding text-popover-foreground shadow-lg/5",
          !media && dialogSizes[size],
          docked && dockedDialogPosition,
          docked &&
            "max-sm:max-w-none max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0 max-sm:opacity-[calc(1-min(var(--kaneo-dialog-stack),1))] max-sm:data-ending-style:[--dialog-slide-y:1rem] max-sm:data-starting-style:[--dialog-slide-y:1rem]",
        )}
      >
        <div
          className={cn(overlayBody, media && "overflow-visible")}
          data-close={showCloseButton && !media}
          data-inset={media ? "none" : inset}
          data-slot="dialog-body"
        >
          <OverlayLayerScope node={layer.node} parent={layer.parent}>
            {children}
          </OverlayLayerScope>
        </div>
        {showCloseButton && !media && (
          <DialogClose
            aria-label={i18n.t("common:actions.close")}
            className={overlayClose}
            render={<Button size="icon-sm" variant="ghost" />}
          >
            <XIcon />
          </DialogClose>
        )}
      </DialogPrimitiveContent>
    </>
  );
}

function DialogHeader({
  visuallyHidden = false,
  ...props
}: Omit<React.ComponentProps<"div">, "className"> & {
  /** Keep the title for assistive tech, draw no bar. */
  visuallyHidden?: boolean;
}) {
  return (
    <div
      data-slot="dialog-header"
      {...props}
      className={visuallyHidden ? "sr-only" : overlayHeader}
    />
  );
}

function DialogFooter(props: Omit<React.ComponentProps<"div">, "className">) {
  return <div data-slot="dialog-footer" {...props} className={overlayFooter} />;
}

function DialogTitle({
  asChild = false,
  className,
  children,
  render,
  ...props
}: React.ComponentProps<typeof DialogPrimitiveTitle> & {
  asChild?: boolean;
}) {
  const resolvedRender =
    asChild && React.isValidElement(children) ? children : render;

  return (
    <DialogPrimitiveTitle
      className={cn("font-semibold text-sm leading-5", className)}
      render={renderWithSlotAs(
        "h2",
        partSlot(props as Record<string, unknown>, "dialog-title"),
        resolvedRender,
      )}
      {...props}
    >
      {asChild ? undefined : children}
    </DialogPrimitiveTitle>
  );
}

function DialogDescription({
  className,
  render,
  ...props
}: React.ComponentProps<typeof DialogPrimitiveDescription>) {
  return (
    <DialogPrimitiveDescription
      className={cn("text-muted-foreground text-ui", className)}
      render={renderWithSlotAs(
        "p",
        partSlot(props as Record<string, unknown>, "dialog-description"),
        render,
      )}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogPopup as DialogContent,
  DialogTitle,
  DialogTrigger,
};
