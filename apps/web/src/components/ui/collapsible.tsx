"use client";

import {
  CollapsiblePanel as CollapsiblePanelPart,
  Collapsible as CollapsibleRoot,
  CollapsibleTrigger as CollapsibleTriggerPart,
} from "@ui-sdk/react/collapsible";
import * as React from "react";

import { cn } from "@/lib/cn";

type RootProps = React.ComponentProps<typeof CollapsibleRoot>;
type TriggerProps = React.ComponentProps<typeof CollapsibleTriggerPart>;
type PanelProps = React.ComponentProps<typeof CollapsiblePanelPart>;

function Collapsible(props: RootProps) {
  return <CollapsibleRoot {...props} />;
}

// `asChild` stays: callers hand the trigger behaviour to their own button.
// UI SDK spells that `render`.
function CollapsibleTrigger({
  asChild = false,
  className,
  children,
  render,
  ...props
}: Omit<TriggerProps, "className"> & {
  asChild?: boolean;
  className?: string;
}) {
  const own = asChild && React.isValidElement(children) ? children : undefined;

  return (
    <CollapsibleTriggerPart
      className={cn("cursor-pointer", className)}
      render={own ?? render}
      {...props}
    >
      {own ? undefined : children}
    </CollapsibleTriggerPart>
  );
}

function CollapsiblePanel({
  className,
  ...props
}: Omit<PanelProps, "className"> & { className?: string }) {
  return (
    <CollapsiblePanelPart
      className={cn(
        "h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0",
        className,
      )}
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
