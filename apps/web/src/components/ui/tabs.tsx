"use client";

import {
  TabsIndicator as TabsIndicatorPart,
  TabsList as TabsListPart,
  TabsPanel as TabsPanelPart,
  Tabs as TabsRoot,
  TabsTab as TabsTabPart,
} from "@ui-sdk/react/tabs";
import type * as React from "react";

import { cn } from "@/lib/cn";

type TabsVariant = "default" | "underline";
type WithClassName<P> = Omit<P, "className" | "children"> & {
  className?: string;
  children?: React.ReactNode;
};

// The SDK selects on arrow keys by default. Base UI only moved focus and
// selected on Enter/Space, and Link-rendered tabs navigate on selection, so
// keep that: callers can still pass activation="automatic".
function Tabs({
  className,
  activation = "manual",
  ...props
}: WithClassName<React.ComponentProps<typeof TabsRoot>>) {
  return (
    <TabsRoot
      activation={activation}
      className={cn(
        "flex flex-col gap-2 data-[orientation=vertical]:flex-row",
        className,
      )}
      data-slot="tabs"
      {...props}
    />
  );
}

function TabsList({
  variant = "default",
  className,
  children,
  ...props
}: WithClassName<React.ComponentProps<typeof TabsListPart>> & {
  variant?: TabsVariant;
}) {
  return (
    <TabsListPart
      className={cn(
        "relative z-0 flex w-fit items-center justify-center gap-x-0.5 text-muted-foreground",
        "data-[orientation=vertical]:flex-col",
        variant === "default"
          ? "rounded-lg bg-muted p-0.5 text-muted-foreground/72"
          : "data-[orientation=vertical]:px-1 data-[orientation=horizontal]:py-1 *:data-[slot=tabs-tab]:hover:bg-accent",
        className,
      )}
      data-slot="tabs-list"
      {...props}
    >
      {children}
      <TabsIndicatorPart
        className={cn(
          // `bottom-0` anchors the indicator to the list's PADDING box while
          // the part derives --active-tab-bottom/-height from the tab's border
          // box. On a TabsList with a border (the rounded pill view switcher)
          // the two boxes differ by the border width, so the highlight sat
          // visibly offset vertically from the tab it was highlighting.
          // `top-0` + an explicit translate measures from the same edge the
          // part does, so the pill lines up on bordered and borderless lists alike.
          "absolute top-0 left-0 h-(--active-tab-height) w-(--active-tab-width) translate-x-(--active-tab-left) translate-y-(--active-tab-top) transition-[width,translate] duration-200 ease-in-out",
          variant === "underline"
            ? "data-[orientation=vertical]:-translate-x-px z-10 bg-primary data-[orientation=horizontal]:h-0.5 data-[orientation=vertical]:w-0.5"
            : "-z-1 rounded-md bg-background shadow-sm/5 dark:bg-input",
        )}
      />
    </TabsListPart>
  );
}

// `nativeButton` is Base UI's switch for non-button triggers; the SDK reads
// the rendered tag instead. Existing Link-rendered tabs still pass it, so it
// is swallowed here rather than leaking onto the DOM.
function TabsTab({
  className,
  nativeButton: _nativeButton,
  ...props
}: WithClassName<React.ComponentProps<typeof TabsTabPart>> & {
  nativeButton?: boolean;
}) {
  return (
    <TabsTabPart
      className={cn(
        "[&_svg]:-mx-0.5 relative flex h-9 shrink-0 grow cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent px-[calc(--spacing(2.5)-1px)] font-medium text-base outline-none transition-[color,background-color,box-shadow] hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring data-disabled:pointer-events-none data-[orientation=vertical]:w-full data-[orientation=vertical]:justify-start data-selected:text-foreground data-disabled:opacity-64 sm:h-8 sm:text-sm [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className,
      )}
      data-slot="tabs-tab"
      {...props}
    />
  );
}

function TabsPanel({
  className,
  ...props
}: WithClassName<React.ComponentProps<typeof TabsPanelPart>>) {
  return (
    <TabsPanelPart
      className={cn("flex-1 outline-none", className)}
      {...props}
    />
  );
}

export {
  Tabs,
  TabsList,
  TabsPanel,
  TabsPanel as TabsContent,
  TabsTab,
  TabsTab as TabsTrigger,
};
