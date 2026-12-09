"use client";

import {
  ToolbarGroup as ToolbarGroupPrimitive,
  Toolbar as ToolbarPrimitive,
  ToolbarSeparator as ToolbarSeparatorPrimitive,
} from "@ui-sdk/react/toolbar";
import type * as React from "react";

import { cn } from "@/lib/cn";

type WithClassName<P> = Omit<P, "className"> & { className?: string };

function Toolbar({
  className,
  ...props
}: WithClassName<React.ComponentProps<typeof ToolbarPrimitive>>) {
  return (
    <ToolbarPrimitive
      className={cn(
        "relative flex gap-2 rounded-xl border bg-card not-dark:bg-clip-padding p-1 text-card-foreground",
        className,
      )}
      data-slot="toolbar"
      {...props}
    />
  );
}

function ToolbarGroup({
  className,
  ...props
}: WithClassName<React.ComponentProps<typeof ToolbarGroupPrimitive>>) {
  return (
    <ToolbarGroupPrimitive
      className={cn("flex items-center gap-1", className)}
      data-slot="toolbar-group"
      {...props}
    />
  );
}

// The SDK separator always runs across its toolbar (vertical in a row), which
// is what every caller passes; an `orientation` prop has no SDK counterpart,
// so it is swallowed instead of leaking to the DOM.
function ToolbarSeparator({
  className,
  orientation: _orientation,
  ...props
}: WithClassName<React.ComponentProps<typeof ToolbarSeparatorPrimitive>> & {
  orientation?: "horizontal" | "vertical";
}) {
  return (
    <ToolbarSeparatorPrimitive
      className={cn(
        "shrink-0 bg-border data-[orientation=horizontal]:my-0.5 data-[orientation=vertical]:my-1.5 data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[orientation=vertical]:w-px data-[orientation=vertical]:not-[[class^='h-']]:not-[[class*='_h-']]:self-stretch",
        className,
      )}
      data-slot="toolbar-separator"
      {...props}
    />
  );
}

export { Toolbar, ToolbarGroup, ToolbarSeparator };
