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
  partSlot,
  renderWithSlot,
  renderWithSlotAs,
} from "@/components/ui/render-element";
import { cn } from "@/lib/utils";

function Sheet({
  container,
  ...props
}: React.ComponentProps<typeof SheetPrimitive>) {
  return (
    <SheetPrimitive
      container={
        container ??
        (typeof document === "undefined" ? undefined : document.body)
      }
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
        "fixed inset-0 z-50 bg-black/32 backdrop-blur-sm transition-all duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0",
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

function SheetPopup({
  className,
  children,
  showCloseButton = true,
  side = "right",
  variant = "default",
  closeProps,
  render,
  ...props
}: Omit<React.ComponentProps<typeof SheetPrimitiveContent>, "children"> & {
  children?: React.ReactNode;
  showCloseButton?: boolean;
  side?: "right" | "left" | "top" | "bottom";
  variant?: "default" | "inset";
  closeProps?: React.ComponentProps<typeof SheetClose>;
}) {
  const horizontal = side === "left" || side === "right";
  const popupSlot = partSlot(props as Record<string, unknown>, "sheet-popup");
  return (
    <>
      <SheetBackdrop />
      <SheetPrimitiveContent
        className={cn(
          "fixed z-50 flex min-h-0 min-w-0 flex-col bg-popover not-dark:bg-clip-padding text-popover-foreground shadow-lg/5 outline-none transition-[opacity,translate] duration-200 ease-in-out will-change-transform before:pointer-events-none before:absolute before:inset-0 before:shadow-[0_1px_--theme(--color-black/4%)] data-ending-style:opacity-0 data-starting-style:opacity-0 max-sm:before:hidden dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
          side === "bottom" &&
            "inset-x-0 bottom-0 h-fit max-h-[calc(100dvh-3rem)] w-full border-t data-ending-style:translate-y-8 data-starting-style:translate-y-8",
          side === "top" &&
            "inset-x-0 top-0 h-fit max-h-[calc(100dvh-3rem)] w-full border-b data-ending-style:-translate-y-8 data-starting-style:-translate-y-8",
          side === "left" &&
            "inset-y-0 left-0 w-[calc(100%-(--spacing(12)))] max-w-md border-e data-ending-style:-translate-x-8 data-starting-style:-translate-x-8",
          side === "right" &&
            "inset-y-0 right-0 w-[calc(100%-(--spacing(12)))] max-w-md border-s data-ending-style:translate-x-8 data-starting-style:translate-x-8",
          variant === "inset" &&
            "before:hidden sm:rounded-2xl sm:border sm:before:rounded-[calc(var(--radius-2xl)-1px)]",
          variant === "inset" &&
            horizontal &&
            (side === "left"
              ? "sm:inset-y-4 sm:left-4"
              : "sm:inset-y-4 sm:right-4"),
          variant === "inset" &&
            side === "bottom" &&
            "sm:inset-x-4 sm:bottom-4 sm:max-h-[calc(100dvh-2rem)] sm:w-auto",
          variant === "inset" &&
            side === "top" &&
            "sm:inset-x-4 sm:top-4 sm:max-h-[calc(100dvh-2rem)] sm:w-auto",
          className,
        )}
        render={renderWithSlot(popupSlot, render)}
        {...props}
      >
        {children}
        {showCloseButton && (
          <SheetClose
            aria-label="Close"
            className="absolute end-2 top-2"
            render={<Button size="icon" variant="ghost" />}
            {...closeProps}
          >
            <XIcon />
          </SheetClose>
        )}
      </SheetPrimitiveContent>
    </>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("flex flex-col gap-2 p-6 max-sm:pb-4", className)}
      data-slot="sheet-header"
      {...props}
    />
  );
}

function SheetTitle({
  className,
  render,
  ...props
}: React.ComponentProps<typeof SheetPrimitiveTitle>) {
  return (
    <SheetPrimitiveTitle
      className={cn(
        "font-heading font-semibold text-xl leading-none",
        className,
      )}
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
      className={cn("text-muted-foreground text-sm", className)}
      render={renderWithSlotAs(
        "p",
        partSlot(props as Record<string, unknown>, "sheet-description"),
        render,
      )}
      {...props}
    />
  );
}

export { Sheet, SheetDescription, SheetHeader, SheetPopup, SheetTitle };
