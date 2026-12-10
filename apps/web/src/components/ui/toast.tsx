"use client";

import {
  createToaster,
  Toast,
  ToastAction,
  ToastDescription,
  ToastRegion,
  ToastTitle,
} from "@ui-sdk/react/toast";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  InfoIcon,
  LoaderCircleIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type * as React from "react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/cn";

const toaster = createToaster<React.ReactNode>();

/**
 * The lib/toast.ts adapter contract: every toast in the app (115 importers)
 * goes through lib/toast.ts, which calls `add({title, description, type,
 * actionProps})` and `close(id)`. This shape is load-bearing; the SDK's own
 * callable toaster stays behind it. Pressing the action dismisses the toast
 * (the SDK's `dismiss: true` default replaces the old manual close in
 * lib/toast.ts, whose redundant `close(id)` call stays a no-op).
 */
interface ToastManagerEntry {
  title?: React.ReactNode;
  description?: React.ReactNode;
  type?: "success" | "error" | "info" | "warning" | "loading";
  actionProps?: {
    children: React.ReactNode;
    onClick?: () => void;
  };
}

const toastManager = {
  add({ title, description, type, actionProps }: ToastManagerEntry): string {
    return toaster({
      title,
      description,
      type: type ?? "default",
      action: actionProps
        ? {
            label: actionProps.children,
            onAction: () => actionProps.onClick?.(),
          }
        : undefined,
    });
  },
  close: (id: string) => {
    toaster.dismiss(id);
  },
};

const TOAST_ICONS = {
  error: CircleAlertIcon,
  info: InfoIcon,
  loading: LoaderCircleIcon,
  success: CircleCheckIcon,
  warning: TriangleAlertIcon,
} as const;

type ToastPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

const POSITION_ALIGN = {
  left: "start",
  center: "center",
  right: "end",
} as const;

function ToastProvider({
  children,
  position = "bottom-right",
}: {
  children?: React.ReactNode;
  position?: ToastPosition;
}) {
  const side = position.startsWith("top") ? "top" : "bottom";
  const align = POSITION_ALIGN[position.split("-")[1]];

  return (
    <>
      {children}
      <ToastRegion
        align={align}
        className={cn(
          "pointer-events-none flex w-[calc(100%-var(--toast-inset)*2)] max-w-90 [--toast-gap:--spacing(3)] [--toast-inset:--spacing(4)] sm:[--toast-inset:--spacing(8)]",
          // Collapsed: the height of the front toast; expanded: every toast plus the gaps between them.
          "h-(--toast-front-height)",
          "data-expanded:h-[calc(var(--toast-stack-height)+(var(--toast-count)-1)*var(--toast-gap))]",
          // Inset from the viewport edge (the SDK only applies the safe-area inset).
          "data-[side=top]:mt-(--toast-inset)",
          "data-[side=bottom]:mb-(--toast-inset)",
          "data-[align=start]:ms-(--toast-inset)",
          "data-[align=end]:me-(--toast-inset)",
          "data-[align=center]:mx-auto",
        )}
        data-slot="toast-viewport"
        maxVisible={Number.POSITIVE_INFINITY}
        side={side}
        toaster={toaster}
      >
        {(toast) => {
          const Icon = TOAST_ICONS[toast.type as keyof typeof TOAST_ICONS];

          return (
            <Toast
              className={cn(
                "pointer-events-auto absolute inset-x-0 bottom-0 z-[calc(9999-var(--toast-index))] h-(--toast-height) w-full select-none overflow-hidden rounded-lg border bg-popover not-dark:bg-clip-padding text-popover-foreground shadow-lg/5 before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
                // Stack layout (SDK stack variables; --y is the collapsed peek offset).
                "in-data-[side=bottom]:[--y:calc(var(--toast-index)*var(--toast-gap)*-1)]",
                "in-data-[side=top]:[--y:calc(var(--toast-index)*var(--toast-gap))]",
                "[translate:var(--toast-swipe-x,0px)_calc(var(--y)+var(--toast-swipe-y,0px))]",
                "[scale:calc(1-var(--toast-index)*.1)]",
                "in-data-[side=top]:origin-top in-data-[side=bottom]:origin-bottom",
                "[transition:translate_.5s_cubic-bezier(.22,1,.36,1),scale_.5s_cubic-bezier(.22,1,.36,1),opacity_.5s,height_.15s]",
                // Collapsed: clip to the front height; behind toasts are invisible.
                "not-data-front:not-data-expanded:h-(--toast-front-height)",
                "not-data-front:not-data-expanded:pointer-events-none not-data-front:not-data-expanded:opacity-0",
                // Expanded: spread by the height of the toasts in front plus gaps.
                "data-expanded:[--y:calc((var(--toast-offset)+var(--toast-index)*var(--toast-gap))*-1)]",
                "in-data-[side=top]:data-expanded:[--y:calc(var(--toast-offset)+var(--toast-index)*var(--toast-gap))]",
                "data-expanded:[scale:1]",
                // Gap fill so hovering across the stack never leaves the region.
                "after:absolute after:left-0 after:h-[calc(var(--toast-gap)+1px)] after:w-full after:content-['']",
                "in-data-[side=top]:after:top-full in-data-[side=bottom]:after:bottom-full",
                // Entering: slide in from the region's edge.
                "data-starting-style:[transition:none]",
                "in-data-[side=bottom]:data-starting-style:[--y:calc(100%+var(--toast-inset))]",
                "in-data-[side=top]:data-starting-style:[--y:calc(-100%-var(--toast-inset))]",
                // Leaving: fade; a swiped toast keeps its swipe offset.
                "data-ending-style:opacity-0 data-swiping:[transition:none]",
              )}
              data-position={position}
            >
              <div className="flex items-center justify-between gap-1.5 overflow-hidden px-3.5 py-3 text-sm">
                <div className="flex gap-2">
                  {Icon && (
                    <div
                      className="[&>svg]:h-lh [&>svg]:w-4 [&_svg]:pointer-events-none [&_svg]:shrink-0"
                      data-slot="toast-icon"
                    >
                      <Icon className="in-data-[type=loading]:animate-spin in-data-[type=error]:text-destructive in-data-[type=info]:text-info in-data-[type=success]:text-success in-data-[type=warning]:text-warning in-data-[type=loading]:opacity-80" />
                    </div>
                  )}

                  <div className="flex flex-col gap-0.5">
                    <ToastTitle
                      className="font-sans font-normal tracking-normal"
                      data-slot="toast-title"
                    />
                    <ToastDescription
                      className="text-muted-foreground"
                      data-slot="toast-description"
                    />
                  </div>
                </div>
                {toast.action && (
                  <ToastAction
                    className={buttonVariants({ size: "xs" })}
                    data-slot="toast-action"
                  >
                    {toast.action.label}
                  </ToastAction>
                )}
              </div>
            </Toast>
          );
        }}
      </ToastRegion>
    </>
  );
}

export { type ToastPosition, ToastProvider, toastManager };
