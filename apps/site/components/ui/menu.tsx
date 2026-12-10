"use client";

import {
  MenuContent as MenuContentPart,
  MenuGroupLabel as MenuGroupLabelPart,
  MenuGroup as MenuGroupPart,
  MenuItem as MenuItemPart,
  Menu as MenuRoot,
  MenuSeparator as MenuSeparatorPart,
  MenuSub as MenuSubPart,
  MenuSubTrigger as MenuSubTriggerPart,
  MenuTrigger as MenuTriggerPart,
} from "@ui-sdk/react/menu";
import { ChevronRightIcon } from "lucide-react";
import * as React from "react";

import { renderWithSlot } from "@/components/ui/render-element";
import { cn } from "@/lib/utils";

// Base UI defaulted menus to full modality; restore that incumbent default
// (the SDK's is only `modal="pointer"`, which leaves the page hoverable).
function Menu({
  modal = true,
  ...props
}: React.ComponentProps<typeof MenuRoot>) {
  return <MenuRoot modal={modal} {...props} />;
}

function MenuTrigger({
  asChild = false,
  className,
  children,
  render,
  ...props
}: React.ComponentProps<typeof MenuTriggerPart> & { asChild?: boolean }) {
  const resolvedRender =
    asChild && React.isValidElement(children) ? children : render;

  return (
    <MenuTriggerPart
      className={className}
      data-slot="menu-trigger"
      render={resolvedRender}
      {...props}
    >
      {asChild ? undefined : children}
    </MenuTriggerPart>
  );
}

function MenuPopup({
  children,
  className,
  sideOffset = 4,
  align = "center",
  alignOffset,
  side = "bottom",
  anchor,
  render,
  popupSlot = "menu-popup",
  ...props
}: React.ComponentProps<typeof MenuContentPart> & { popupSlot?: string }) {
  return (
    <MenuContentPart
      align={align}
      alignOffset={alignOffset}
      anchor={anchor}
      className={cn(
        "relative z-50 flex not-[class*='w-']:min-w-32 origin-(--transform-origin) overflow-visible rounded-lg border bg-popover not-dark:bg-clip-padding p-0 shadow-lg/5 outline-none transition-[scale,opacity,transform] duration-150 ease-out [--popup-available-height:var(--available-height)] data-starting-style:scale-96 data-starting-style:opacity-0 data-ending-style:scale-98 data-ending-style:opacity-0 data-[side=top]:data-starting-style:translate-y-1 data-[side=bottom]:data-starting-style:-translate-y-1 data-[side=left]:data-starting-style:translate-x-1 data-[side=right]:data-starting-style:-translate-x-1 before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] focus:outline-none dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
        className,
      )}
      data-slot="menu-popup"
      render={renderWithSlot(popupSlot, render)}
      side={side}
      sideOffset={sideOffset}
      {...props}
    >
      <div className="max-h-(--popup-available-height) w-full overflow-y-auto p-1">
        {children as React.ReactNode}
      </div>
    </MenuContentPart>
  );
}

function MenuGroup(props: React.ComponentProps<typeof MenuGroupPart>) {
  return <MenuGroupPart data-slot="menu-group" {...props} />;
}

function MenuItem({
  className,
  inset,
  variant = "default",
  onClick,
  onSelect,
  ...props
}: React.ComponentProps<typeof MenuItemPart> & {
  inset?: boolean;
  variant?: "default" | "destructive";
  onClick?: (event: Event) => unknown;
}) {
  return (
    <MenuItemPart
      className={cn(
        "[&>svg]:-mx-0.5 flex min-h-8 cursor-default select-none items-center gap-2 rounded-sm px-2 py-1 pointer-coarse:text-base text-ui text-foreground outline-none data-disabled:pointer-events-none data-highlighted:bg-accent data-inset:ps-8 data-[variant=destructive]:text-destructive-foreground data-highlighted:text-accent-foreground data-disabled:opacity-64 sm:min-h-7 [&>svg:not([class*='opacity-'])]:opacity-80 [&>svg:not([class*='size-'])]:size-4.5 sm:[&>svg:not([class*='size-'])]:size-4 [&>svg]:pointer-events-none [&>svg]:shrink-0",
        className,
      )}
      data-inset={inset}
      data-slot="menu-item"
      data-variant={variant}
      onSelect={(event) => {
        onSelect?.(event);
        onClick?.(event);
      }}
      {...props}
    />
  );
}

function MenuGroupLabel({
  className,
  inset,
  render,
  ...props
}: React.ComponentProps<typeof MenuGroupLabelPart> & {
  inset?: boolean;
}) {
  return (
    <MenuGroupLabelPart
      className={cn(
        "px-2 py-1.5 font-medium text-muted-foreground text-xs data-inset:ps-9 sm:data-inset:ps-8",
        className,
      )}
      data-inset={inset}
      data-slot="menu-label"
      render={renderWithSlot("menu-label", render)}
      {...props}
    />
  );
}

function MenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof MenuSeparatorPart>) {
  return (
    <MenuSeparatorPart
      className={cn("mx-2 my-1 h-px bg-border", className)}
      data-slot="menu-separator"
      {...props}
    />
  );
}

function MenuSub(props: React.ComponentProps<typeof MenuSubPart>) {
  return <MenuSubPart data-slot="menu-sub" {...props} />;
}

function MenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: React.ComponentProps<typeof MenuSubTriggerPart> & {
  inset?: boolean;
}) {
  return (
    <MenuSubTriggerPart
      className={cn(
        "flex min-h-8 items-center gap-2 rounded-sm px-2 py-1 pointer-coarse:text-base text-ui text-foreground outline-none data-disabled:pointer-events-none data-highlighted:bg-accent data-open:bg-accent data-inset:ps-8 data-highlighted:text-accent-foreground data-open:text-accent-foreground data-disabled:opacity-64 sm:min-h-7 [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none",
        className,
      )}
      data-inset={inset}
      data-slot="menu-sub-trigger"
      {...props}
    >
      {children as React.ReactNode}
      <ChevronRightIcon className="-me-0.5 ms-auto opacity-80" />
    </MenuSubTriggerPart>
  );
}

function MenuSubPopup({
  className,
  sideOffset = 0,
  alignOffset,
  align = "start",
  ...props
}: React.ComponentProps<typeof MenuContentPart> & {
  align?: React.ComponentProps<typeof MenuContentPart>["align"];
  sideOffset?: React.ComponentProps<typeof MenuContentPart>["sideOffset"];
  alignOffset?: React.ComponentProps<typeof MenuContentPart>["alignOffset"];
}) {
  const defaultAlignOffset = align !== "center" ? -5 : undefined;

  return (
    <MenuPopup
      align={align}
      alignOffset={alignOffset ?? defaultAlignOffset}
      className={className}
      popupSlot="menu-sub-content"
      side="inline-end"
      sideOffset={sideOffset}
      {...props}
    />
  );
}

export {
  Menu as DropdownMenu,
  MenuGroup as DropdownMenuGroup,
  MenuGroupLabel as DropdownMenuLabel,
  MenuItem as DropdownMenuItem,
  MenuPopup as DropdownMenuContent,
  MenuSeparator as DropdownMenuSeparator,
  MenuSub as DropdownMenuSub,
  MenuSubPopup as DropdownMenuSubContent,
  MenuSubTrigger as DropdownMenuSubTrigger,
  MenuTrigger as DropdownMenuTrigger,
};
