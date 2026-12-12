"use client";

import {
  SelectContent as SelectContentPart,
  SelectItemIndicator,
  SelectItem as SelectItemPart,
  SelectItemText as SelectItemTextPart,
  SelectList,
  Select as SelectRoot,
  SelectScrollDownArrow as SelectScrollDownArrowPart,
  SelectScrollUpArrow as SelectScrollUpArrowPart,
  SelectTrigger as SelectTriggerPart,
  SelectValue as SelectValuePart,
} from "@ui-sdk/react/select";
import { cva, type VariantProps } from "class-variance-authority";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronsUpDownIcon,
  ChevronUpIcon,
} from "lucide-react";
import * as React from "react";

import { useOverlayPopupSurface } from "@/components/ui/overlay-layer";
import { renderWithSlot } from "@/components/ui/render-element";
import { cn } from "@/lib/cn";

const Select = SelectRoot;

const selectTriggerVariants = cva(
  "relative inline-flex min-h-9 w-full min-w-36 cursor-pointer select-none items-center justify-between gap-2 rounded-md border border-input bg-background not-dark:bg-clip-padding px-[calc(--spacing(3)-1px)] text-left pointer-coarse:text-base text-ui text-foreground shadow-xs/5 outline-none ring-ring/24 transition-shadow before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-md)-1px)] not-data-disabled:not-focus-visible:not-aria-invalid:not-data-pressed:not-data-open:before:shadow-[0_1px_--theme(--color-black/4%)] pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 focus-visible:border-ring focus-visible:ring-[3px] aria-invalid:border-destructive/36 focus-visible:aria-invalid:border-destructive/64 focus-visible:aria-invalid:ring-destructive/16 data-disabled:pointer-events-none data-disabled:opacity-64 sm:min-h-8 dark:bg-input/32 dark:aria-invalid:ring-destructive/24 dark:not-data-disabled:not-focus-visible:not-aria-invalid:not-data-pressed:not-data-open:before:shadow-[0_-1px_--theme(--color-white/6%)] [&_svg:not([class*='opacity-'])]:opacity-80 [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0 [[data-disabled],:focus-visible,[aria-invalid],[data-pressed],[data-open]]:shadow-none",
  {
    defaultVariants: { size: "default" },
    variants: {
      size: {
        default: "",
        lg: "min-h-10 sm:min-h-9",
        sm: "min-h-8 gap-1.5 px-[calc(--spacing(2.5)-1px)] sm:min-h-7",
      },
    },
  },
);

const selectTriggerIconClassName = "-me-1 size-4.5 opacity-80 sm:size-4";

function SelectValue({
  className,
  ...props
}: React.ComponentProps<typeof SelectValuePart>) {
  return (
    <SelectValuePart
      className={cn(
        "flex-1 truncate data-placeholder:text-muted-foreground",
        className,
      )}
      data-slot="select-value"
      {...props}
    />
  );
}

function SelectTrigger({
  className,
  size = "default",
  children,
  ...props
}: React.ComponentProps<typeof SelectTriggerPart> &
  VariantProps<typeof selectTriggerVariants>) {
  return (
    <SelectTriggerPart
      className={cn(selectTriggerVariants({ size }), className)}
      data-slot="select-trigger"
      {...props}
    >
      {children as React.ReactNode}
      <span aria-hidden="true" data-slot="select-icon">
        <ChevronsUpDownIcon className={selectTriggerIconClassName} />
      </span>
    </SelectTriggerPart>
  );
}

function SelectScrollUpArrow({
  className,
  ...props
}: React.ComponentProps<typeof SelectScrollUpArrowPart>) {
  return (
    <SelectScrollUpArrowPart
      className={cn(
        "absolute top-0 z-50 flex h-6 w-full cursor-default items-center justify-center before:pointer-events-none before:absolute before:inset-x-px before:top-px before:h-[200%] before:rounded-t-[calc(var(--radius-lg)-1px)] before:bg-linear-to-b before:from-50% before:from-popover",
        className,
      )}
      data-slot="select-scroll-up-arrow"
      {...props}
    >
      <ChevronUpIcon className="relative size-4.5 sm:size-4" />
    </SelectScrollUpArrowPart>
  );
}

function SelectScrollDownArrow({
  className,
  ...props
}: React.ComponentProps<typeof SelectScrollDownArrowPart>) {
  return (
    <SelectScrollDownArrowPart
      className={cn(
        "absolute bottom-0 z-50 flex h-6 w-full cursor-default items-center justify-center before:pointer-events-none before:absolute before:inset-x-px before:bottom-px before:h-[200%] before:rounded-b-[calc(var(--radius-lg)-1px)] before:bg-linear-to-t before:from-50% before:from-popover",
        className,
      )}
      data-slot="select-scroll-down-arrow"
      {...props}
    >
      <ChevronDownIcon className="relative size-4.5 sm:size-4" />
    </SelectScrollDownArrowPart>
  );
}

function SelectPopup({
  children,
  className,
  side = "bottom",
  sideOffset = 4,
  collisionPadding = 5,
  align = "start",
  alignOffset = 0,
  alignItemWithTrigger = true,
  anchor,
  render,
  ...props
}: React.ComponentProps<typeof SelectContentPart>) {
  // The SDK content part is the top-layer popover: it wears the positioner
  // slot; the popup slot stays on the visual box below.
  const popupRef = useOverlayPopupSurface();
  return (
    <SelectContentPart
      align={align}
      alignItemWithTrigger={alignItemWithTrigger}
      alignOffset={alignOffset}
      anchor={anchor}
      className="origin-(--transform-origin) overflow-visible text-foreground transition-[scale,opacity,transform] duration-150 ease-out [--popup-anchor-width:var(--anchor-width)] [--popup-available-height:var(--available-height)] data-starting-style:scale-98 data-ending-style:scale-98 data-starting-style:opacity-0 data-ending-style:opacity-0 data-[side=top]:data-starting-style:translate-y-1 data-[side=bottom]:data-starting-style:-translate-y-1 data-[side=left]:data-starting-style:translate-x-1 data-[side=right]:data-starting-style:-translate-x-1"
      data-slot="select-positioner"
      render={renderWithSlot("select-positioner", render, popupRef)}
      side={side}
      collisionPadding={collisionPadding}
      sideOffset={sideOffset}
      {...props}
    >
      <SelectScrollUpArrow />
      <div
        className="relative h-full min-w-(--popup-anchor-width) rounded-lg border bg-popover not-dark:bg-clip-padding shadow-lg/5 before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] dark:before:shadow-[0_-1px_--theme(--color-white/6%)]"
        data-slot="select-popup"
      >
        <SelectList
          className={cn(
            "max-h-(--popup-available-height) overflow-y-auto p-1",
            className,
          )}
          data-slot="select-list"
        >
          {children as React.ReactNode}
        </SelectList>
      </div>
      <SelectScrollDownArrow />
    </SelectContentPart>
  );
}

// The SDK item text only draws string children (anything else falls back to the
// item's label, then its value, so a row with an icon shows its opaque id) and
// the closed trigger reads the item's label. Rich rows therefore render their
// nodes through a function child, and a label is derived from their text.
function textOf(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return `${node}`;
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node))
    return textOf(node.props.children);
  return "";
}

function SelectItem({
  className,
  children,
  label,
  ...props
}: React.ComponentProps<typeof SelectItemPart>) {
  const plain = typeof children === "string";
  return (
    <SelectItemPart
      className={cn(
        "grid min-h-8 in-data-[side=none]:min-w-[calc(var(--anchor-width)+1.25rem)] cursor-default grid-cols-[1rem_1fr] items-center gap-2 rounded-sm py-1 ps-2 pe-4 pointer-coarse:text-base text-ui outline-none data-disabled:pointer-events-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:opacity-64 sm:min-h-7 [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className,
      )}
      data-slot="select-item"
      label={label ?? (plain ? undefined : textOf(children as React.ReactNode))}
      {...props}
    >
      <SelectItemIndicator className="col-start-1">
        <CheckIcon className="size-4" />
      </SelectItemIndicator>
      <SelectItemTextPart className="col-start-2 min-w-0">
        {plain ? children : () => children as React.ReactNode}
      </SelectItemTextPart>
    </SelectItemPart>
  );
}

export {
  Select,
  SelectItem,
  SelectPopup as SelectContent,
  SelectTrigger,
  SelectValue,
};
