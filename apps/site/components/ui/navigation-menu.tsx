"use client";

import {
  MenuContent,
  MenuItem as MenuItemPart,
  Menu as MenuRoot,
  MenuTrigger as MenuTriggerPart,
} from "@ui-sdk/react/menu";
import { ChevronDownIcon } from "lucide-react";
import * as React from "react";

import { renderWithSlot } from "@/components/ui/render-element";
import { cn } from "@/lib/utils";

function NavigationMenu({
  className,
  children,
  viewport: _viewport,
  delayDuration: _delayDuration,
  skipDelayDuration: _skipDelayDuration,
  ...props
}: React.ComponentProps<"div"> & {
  viewport?: boolean;
  delayDuration?: number;
  skipDelayDuration?: number;
}) {
  return (
    <nav
      className={cn(
        "relative z-10 flex max-w-max flex-1 items-center justify-center",
        className,
      )}
      data-slot="navigation-menu"
    >
      <div {...props}>{children}</div>
    </nav>
  );
}

function NavigationMenuList({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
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
}: React.ComponentProps<"div">) {
  return (
    <MenuRoot>
      <div
        className={cn("relative", className)}
        data-slot="navigation-menu-item"
        {...props}
      />
    </MenuRoot>
  );
}

const NavigationMenuPopupContext = React.createContext(false);

const navigationMenuTriggerStyle = () =>
  "group inline-flex h-10 w-max items-center justify-center rounded-md px-4 py-2 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground focus:outline-none disabled:pointer-events-none disabled:opacity-50";

function NavigationMenuTrigger({
  className,
  children,
  asChild,
  render,
  ...props
}: React.ComponentProps<typeof MenuTriggerPart> & { asChild?: boolean }) {
  const resolvedRender =
    asChild && React.isValidElement(children) ? children : render;
  return (
    <MenuTriggerPart
      className={cn(navigationMenuTriggerStyle(), "group", className)}
      data-slot="navigation-menu-trigger"
      render={resolvedRender}
      {...props}
    >
      {asChild ? undefined : (children as React.ReactNode)}
      <ChevronDownIcon
        aria-hidden="true"
        className="relative top-px ml-1 size-3 transition duration-200 group-data-open:rotate-180"
      />
    </MenuTriggerPart>
  );
}

function NavigationMenuContent({
  className,
  sideOffset = 5,
  align = "start",
  children,
  render,
  ...props
}: React.ComponentProps<typeof MenuContent>) {
  return (
    <NavigationMenuPopupContext.Provider value={true}>
      <MenuContent
        align={align}
        className={cn(
          "z-50 rounded-md border bg-popover p-2 text-popover-foreground shadow-lg data-ending-style:opacity-0 data-starting-style:opacity-0 data-ending-style:scale-95 data-starting-style:scale-95",
          className,
        )}
        data-slot="navigation-menu-content"
        render={renderWithSlot("navigation-menu-content", render)}
        side="bottom"
        sideOffset={sideOffset}
        {...props}
      >
        {children as React.ReactNode}
      </MenuContent>
    </NavigationMenuPopupContext.Provider>
  );
}

const NavigationMenuLink = React.forwardRef<
  HTMLAnchorElement,
  React.ComponentProps<"a">
>(({ className, children, ...props }, ref) => {
  const inPopup = React.useContext(NavigationMenuPopupContext);
  const link = (
    <a
      className={cn(
        "block select-none space-y-1 rounded-md p-3 leading-none no-underline outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground",
        className,
      )}
      data-slot="navigation-menu-link"
      ref={ref}
      {...props}
    >
      {children}
    </a>
  );

  return inPopup ? <MenuItemPart render={link} /> : link;
});
NavigationMenuLink.displayName = "NavigationMenuLink";

export {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
  navigationMenuTriggerStyle,
};
