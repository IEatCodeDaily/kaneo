"use client";

import {
  createToaster,
  Toast,
  ToastAction,
  type ToastData,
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

/*
 * The SDK toaster is callable (`toaster(title, opts)`), but lib/toast.ts — the
 * single adapter for 115 importing files — speaks the old manager shape. Keep
 * that shape verbatim (`.add({...}) -> id`, `.close(id)`) over the SDK queue so
 * lib/toast.ts is untouched by this migration. Pressing an action still closes
 * the toast: the SDK's ToastAction dismisses after the handler by default.
 */
type ManagerAddOptions = {
  title: string;
  description?: string;
  type?: "success" | "error" | "info" | "warning" | "loading";
  actionProps?: { children: React.ReactNode; onClick?: () => void };
};

const toastManager = {
  add(options: ManagerAddOptions): string {
    const actionProps = options.actionProps;
    return toaster(options.title, {
      description: options.description,
      type: options.type,
      action: actionProps
        ? {
            label: actionProps.children,
            onAction: () => {
              actionProps.onClick?.();
            },
          }
        : undefined,
    });
  },
  close(id: string) {
    toaster.dismiss(id);
  },
};

// Evidence hook for tests/ui-render: the render harness fires the adapter's
// states (a stacked trio with an action, a toast above an open dialog)
// through lib/toast's shape because no product surface produces an action
// toast. Present only in evidence builds (VITE_KANEO_EVIDENCE=1 bun run
// build); normal builds tree-shake it, so production never exposes it.
if (import.meta.env.VITE_KANEO_EVIDENCE === "1") {
  (
    window as { __kaneoToastManager?: typeof toastManager }
  ).__kaneoToastManager = toastManager;
}

const TOAST_ICONS = {
  error: CircleAlertIcon,
  info: InfoIcon,
  loading: LoaderCircleIcon,
  success: CircleCheckIcon,
  warning: TriangleAlertIcon,
} as const;

export type ToastPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

const POSITION_MAP: Record<
  ToastPosition,
  { align: "center" | "end" | "start"; side: "bottom" | "top" }
> = {
  "bottom-center": { align: "center", side: "bottom" },
  "bottom-left": { align: "start", side: "bottom" },
  "bottom-right": { align: "end", side: "bottom" },
  "top-center": { align: "center", side: "top" },
  "top-left": { align: "start", side: "top" },
  "top-right": { align: "end", side: "top" },
};

function ToastProvider({
  children,
  position = "bottom-right",
}: {
  children: React.ReactNode;
  position?: ToastPosition;
}) {
  return (
    <>
      {children}
      <Toasts position={position} />
    </>
  );
}

// The SDK injects the region's own positioning (fixed, z-index, flex column,
// safe-area/keyboard insets) — these utilities only keep the incumbent inset
// from the edge and the collapsed/expanded stack height on top of it.
const REGION_CLASS = cn(
  "[--toast-inset:--spacing(4)] sm:[--toast-inset:--spacing(8)]",
  "w-[calc(100%-var(--toast-inset)*2)] max-w-90",
  "h-(--toast-front-height) data-expanded:h-[calc(var(--toast-stack-height)+(var(--toast-count)-1)*12px)]",
  "data-[side=bottom]:bottom-(--toast-inset) data-[side=top]:top-(--toast-inset)",
  "data-[align=start]:start-(--toast-inset) data-[align=end]:end-(--toast-inset)",
  // Collapsed stack: a hover strip above the region over the peeked toasts,
  // so hovering the 12px peek expands the stack like the old per-toast gap fill.
  "not-data-expanded:after:absolute not-data-expanded:after:bottom-full not-data-expanded:after:h-[calc((var(--toast-count)-1)*12px)] not-data-expanded:after:inset-x-0",
);

// The SDK stack recipe (docs/toast "Styling") with the incumbent's peek (12px)
// and scale (0.1/step) numbers. Swipes keep translating via --toast-swipe-x/y;
// a non-swipe exit fades in place.
const TOAST_CLASS = cn(
  // The incumbent scaled around the top edge: top-origin keeps each stacked
  // card's visible peek at the full 12px (bottom-origin ate ~3px/step of it —
  // measured 5.2px peek pitch vs the incumbent's 12px; re-check N/SF1).
  "origin-top absolute inset-x-0 bottom-0 z-[calc(10-var(--toast-index))] h-(--toast-height) select-none overflow-hidden",
  "rounded-lg border bg-popover not-dark:bg-clip-padding text-popover-foreground shadow-lg/5",
  "before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
  "[transition:translate_.4s_cubic-bezier(.22,1,.36,1),scale_.4s_cubic-bezier(.22,1,.36,1),opacity_.4s,height_.15s]",
  "[translate:var(--toast-swipe-x,0px)_calc(var(--toast-index)*-12px_+_var(--toast-swipe-y,0px))]",
  "[scale:calc(1-var(--toast-index)*0.1)]",
  "not-data-front:not-data-expanded:h-(--toast-front-height)",
  "data-expanded:[translate:var(--toast-swipe-x,0px)_calc(-1*(var(--toast-offset)_+_var(--toast-index)*12px)_-_var(--toast-swipe-y,0px))] data-expanded:scale-100",
  "data-swiping:transition-none data-starting-style:transition-none",
  "data-starting-style:data-front:[translate:0_calc(100%_+_var(--toast-inset,1rem))]",
  "data-starting-style:not-data-front:opacity-0",
  "data-ending-style:opacity-0",
  "motion-reduce:[transition-property:opacity]",
);

function Toasts({ position = "bottom-right" }: { position?: ToastPosition }) {
  const { side, align } = POSITION_MAP[position];

  return (
    <ToastRegion
      align={align}
      aria-live="off"
      // Base UI's modal inert walker exempts [aria-live] elements from
      // aria-hidden (markOthers) — without an aria-live attribute the region
      // is hidden from AT while a Base UI dialog is open. "off" (not
      // "polite"): the SDK already announces via its own per-toast live
      // regions, so a polite region double-announced every toast (re-check
      // N1). The attribute value is irrelevant to the exemption.
      className={REGION_CLASS}
      data-slot="toast-region"
      side={side}
      toaster={toaster}
    >
      {(toast: ToastData<React.ReactNode>) => {
        const Icon =
          toast.type && toast.type !== "default"
            ? TOAST_ICONS[toast.type]
            : null;

        return (
          <Toast className={TOAST_CLASS} data-slot="toast">
            <div className="pointer-events-auto flex items-center justify-between gap-1.5 px-3.5 py-3 text-sm">
              <div className="flex gap-2">
                {Icon && (
                  <div
                    className="[&>svg]:h-lh [&>svg]:w-4 [&_svg]:pointer-events-none [&_svg]:shrink-0"
                    data-slot="toast-icon"
                  >
                    <Icon className="in-data-[type=loading]:animate-spin in-data-[type=error]:text-destructive in-data-[type=info]:text-info in-data-[type=loading]:opacity-80 in-data-[type=success]:text-success in-data-[type=warning]:text-warning" />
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
              <ToastAction
                className={buttonVariants({ size: "xs" })}
                data-slot="toast-action"
              />
            </div>
          </Toast>
        );
      }}
    </ToastRegion>
  );
}

export { ToastProvider, toastManager };
