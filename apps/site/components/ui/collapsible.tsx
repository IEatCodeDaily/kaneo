"use client";

import {
  CollapsiblePanel as CollapsiblePanelPart,
  Collapsible as CollapsibleRoot,
  CollapsibleTrigger as CollapsibleTriggerPart,
} from "@ui-sdk/react/collapsible";
import type * as React from "react";

import { cn } from "@/lib/utils";

function Collapsible({
  ...props
}: React.ComponentProps<typeof CollapsibleRoot>) {
  return <CollapsibleRoot data-slot="collapsible" {...props} />;
}

function CollapsibleTrigger({
  className,
  ...props
}: Omit<React.ComponentProps<typeof CollapsibleTriggerPart>, "className"> & {
  className?: string;
}) {
  return (
    <CollapsibleTriggerPart
      className={cn("cursor-pointer", className)}
      data-slot="collapsible-trigger"
      {...props}
    />
  );
}

function CollapsiblePanel({
  className,
  ...props
}: Omit<React.ComponentProps<typeof CollapsiblePanelPart>, "className"> & {
  className?: string;
}) {
  return (
    <CollapsiblePanelPart
      className={cn(
        "h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0",
        className,
      )}
      data-slot="collapsible-panel"
      {...props}
    />
  );
}

export {
  Collapsible,
  CollapsiblePanel,
  CollapsiblePanel as CollapsibleContent,
  CollapsibleTrigger,
};
