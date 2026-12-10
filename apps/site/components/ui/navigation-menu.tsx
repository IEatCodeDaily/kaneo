"use client";

import {
  NavigationMenuContent as NavigationMenuContentPart,
  NavigationMenuItem as NavigationMenuItemPart,
  NavigationMenuLink as NavigationMenuLinkPart,
  NavigationMenuList as NavigationMenuListPart,
  NavigationMenu as NavigationMenuRoot,
  NavigationMenuTrigger as NavigationMenuTriggerPart,
} from "@ui-sdk/react/navigation-menu";
import { ChevronDownIcon } from "lucide-react";
import type * as React from "react";
import { renderWithSlot } from "@/components/ui/render-element";
import { cn } from "@/lib/utils";

// The incumbent (Radix) took `viewport`, `delayDuration` and `skipDelayDuration`.
// A content part without a viewport part is its own popup in the SDK, it opens
// on hover by default like Radix, and it switches between open triggers at once,
// so only the open delay maps; the other two are swallowed.
function NavigationMenu({
  className,
  delayDuration,
  viewport: _viewport,
  skipDelayDuration: _skipDelayDuration,
  ...props
}: React.ComponentProps<typeof NavigationMenuRoot> & {
  delayDuration?: number;
  skipDelayDuration?: number;
  viewport?: boolean;
}) {
  return (
    <NavigationMenuRoot
      className={cn(
        "relative z-10 flex max-w-max flex-1 items-center justify-center",
        className,
      )}
      data-slot="navigation-menu"
      delay={delayDuration}
      {...props}
    />
  );
}

function NavigationMenuList({
  className,
  ...props
}: React.ComponentProps<typeof NavigationMenuListPart>) {
  return (
    <NavigationMenuListPart
      className={cn(
        "group flex flex-1 list-none items-center justify-center gap-1",
        className,
      )}
      data-slot="navigation-menu-list"
      {...props}
    />
  );
}

function NavigationMenuItem({
  className,
  ...props
}: React.ComponentProps<typeof NavigationMenuItemPart>) {
  return (
    <NavigationMenuItemPart
      className={cn("relative", className)}
      data-slot="navigation-menu-item"
      {...props}
    />
  );
}

function NavigationMenuTrigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof NavigationMenuTriggerPart>) {
  return (
    <NavigationMenuTriggerPart
      className={cn(
        "inline-flex h-8 items-center justify-center gap-1.5 rounded-none bg-transparent px-2 py-1.5 font-medium text-muted-foreground text-sm transition-colors duration-200 hover:text-foreground data-open:text-foreground [&[data-open]>svg]:rotate-180",
        className,
      )}
      data-slot="navigation-menu-trigger"
      {...props}
    >
      {children as React.ReactNode}
      <ChevronDownIcon
        aria-hidden="true"
        className="relative top-[1px] size-3.5 transition-transform duration-200"
      />
    </NavigationMenuTriggerPart>
  );
}

// The incumbent placed the content `top-full mt-2` under its trigger.
function NavigationMenuContent({
  className,
  render,
  sideOffset = 8,
  ...props
}: React.ComponentProps<typeof NavigationMenuContentPart>) {
  return (
    <NavigationMenuContentPart
      className={cn(
        "overflow-visible data-ending-style:scale-95 data-starting-style:scale-95 data-ending-style:opacity-0 data-starting-style:opacity-0",
        className,
      )}
      data-slot="navigation-menu-content"
      render={renderWithSlot("navigation-menu-content", render)}
      sideOffset={sideOffset}
      {...props}
    />
  );
}

function NavigationMenuLink({
  className,
  ...props
}: React.ComponentProps<typeof NavigationMenuLinkPart>) {
  return (
    <NavigationMenuLinkPart
      className={cn(
        "block select-none rounded-none px-2 py-1.5 text-muted-foreground text-sm no-underline outline-none transition-colors hover:bg-accent/50 hover:text-foreground focus:bg-accent/50 focus:text-foreground",
        className,
      )}
      data-slot="navigation-menu-link"
      {...props}
    />
  );
}

export {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
};
