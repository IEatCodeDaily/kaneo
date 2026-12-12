"use client";

import {
  MenuCheckboxItem as MenuCheckboxItemPart,
  MenuContent as MenuContentPart,
  MenuGroupLabel as MenuGroupLabelPart,
  MenuGroup as MenuGroupPart,
  MenuItemIndicator,
  MenuItem as MenuItemPart,
  MenuRadioGroup as MenuRadioGroupPart,
  MenuRadioItem as MenuRadioItemPart,
  Menu as MenuRoot,
  MenuSeparator as MenuSeparatorPart,
  MenuSub as MenuSubPart,
  MenuSubTrigger as MenuSubTriggerPart,
  MenuTrigger as MenuTriggerPart,
} from "@ui-sdk/react/menu";
import { ChevronRightIcon } from "lucide-react";
import * as React from "react";

import { useOverlayPopupSurface } from "@/components/ui/overlay-layer";
import { renderWithSlot } from "@/components/ui/render-element";
import { cn } from "@/lib/cn";

// Base UI defaulted menus to full modality (the page went inert while a menu
// was open); the SDK defaults to `modal="pointer"` and leaves hover state on
// the page. Restore the incumbent default; callers can still override.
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
  collisionPadding = 5,
  align = "center",
  alignOffset,
  side = "bottom",
  anchor,
  render,
  popupSlot = "menu-popup",
  ...props
}: React.ComponentProps<typeof MenuContentPart> & { popupSlot?: string }) {
  // The SDK content part is itself the top-layer popover: the positioner
  // slot rides its own element (the overlay wiring and the render harness
  // anchor on it) and the incumbent popup slot stays on the visual box.
  // popupRef reaches the element through renderWithSlot — the SDK drops a
  // wrapper's JSX ref.
  const popupRef = useOverlayPopupSurface();
  return (
    <MenuContentPart
      align={align}
      alignOffset={alignOffset}
      anchor={anchor}
      className="relative z-50 flex origin-(--transform-origin) overflow-visible p-0 outline-none transition-[scale,opacity,transform] duration-150 ease-out [--popup-available-height:var(--available-height)] data-starting-style:scale-96 data-starting-style:opacity-0 data-ending-style:scale-98 data-ending-style:opacity-0 data-[side=top]:data-starting-style:translate-y-1 data-[side=bottom]:data-starting-style:-translate-y-1 data-[side=left]:data-starting-style:translate-x-1 data-[side=right]:data-starting-style:-translate-x-1 focus:outline-none"
      data-slot={`${popupSlot}-positioner`}
      render={renderWithSlot(`${popupSlot}-positioner`, render, popupRef)}
      side={side}
      collisionPadding={collisionPadding}
      sideOffset={sideOffset}
      {...props}
    >
      <div
        className={cn(
          "not-[class*='w-']:min-w-32 relative max-h-(--popup-available-height) w-full overflow-y-auto rounded-lg border bg-popover not-dark:bg-clip-padding p-1 shadow-lg/5 before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
          className,
        )}
        data-slot={popupSlot}
      >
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
  closeOnClick,
  closeOnSelect,
  onClick,
  onSelect,
  ...props
}: React.ComponentProps<typeof MenuItemPart> & {
  inset?: boolean;
  variant?: "default" | "destructive";
  closeOnClick?: boolean;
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
      closeOnSelect={closeOnSelect ?? closeOnClick}
      onSelect={(event) => {
        onSelect?.(event);
        onClick?.(event);
      }}
      {...props}
    />
  );
}

function MenuCheckboxItem({
  className,
  children,
  checked,
  closeOnClick,
  closeOnSelect,
  variant = "default",
  value,
  ...props
}: Omit<React.ComponentProps<typeof MenuCheckboxItemPart>, "value"> & {
  closeOnClick?: boolean;
  value?: string;
  variant?: "default" | "switch";
}) {
  const generatedValue = React.useId();
  return (
    <MenuCheckboxItemPart
      checked={checked}
      closeOnSelect={closeOnSelect ?? closeOnClick}
      value={value ?? generatedValue}
      className={cn(
        "grid min-h-8 in-data-[side=none]:min-w-[calc(var(--anchor-width)+1.25rem)] cursor-default items-center gap-2 rounded-sm py-1 ps-2 pointer-coarse:text-base text-ui text-foreground outline-none data-disabled:pointer-events-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:opacity-64 sm:min-h-7 [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        variant === "switch"
          ? "grid-cols-[1fr_auto] gap-4 pe-1.5"
          : "grid-cols-[1rem_1fr] pe-4",
        className,
      )}
      data-slot="menu-checkbox-item"
      {...props}
    >
      {variant === "switch" ? (
        <>
          <span className="col-start-1">{children as React.ReactNode}</span>
          <MenuItemIndicator
            className="inset-shadow-[0_1px_--theme(--color-black/4%)] inline-flex h-[calc(var(--thumb-size)+2px)] w-[calc(var(--thumb-size)*2-2px)] shrink-0 items-center rounded-full p-px outline-none transition-[background-color,box-shadow] duration-200 [--thumb-size:--spacing(4)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background data-checked:bg-primary data-unchecked:bg-input data-disabled:opacity-64 sm:[--thumb-size:--spacing(3)]"
            keepMounted
          >
            <span className="pointer-events-none block aspect-square h-full in-[[data-slot=menu-checkbox-item][data-checked]]:origin-[var(--thumb-size)_50%] origin-left in-[[data-slot=menu-checkbox-item][data-checked]]:translate-x-[calc(var(--thumb-size)-4px)] in-[[data-slot=menu-checkbox-item]:active]:not-data-disabled:scale-x-110 in-[[data-slot=menu-checkbox-item]:active]:rounded-[var(--thumb-size)/calc(var(--thumb-size)*1.10)] rounded-(--thumb-size) bg-background shadow-sm/5 will-change-transform [transition:translate_.15s,border-radius_.15s,scale_.1s_.1s,transform-origin_.15s]" />
          </MenuItemIndicator>
        </>
      ) : (
        <>
          <MenuItemIndicator className="col-start-1">
            <svg
              fill="none"
              height="24"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
              viewBox="0 0 24 24"
              width="24"
              xmlns="http://www.w3.org/2000/svg"
            >
              <title>Check</title>
              <path d="M5.252 12.7 10.2 18.63 18.748 5.37" />
            </svg>
          </MenuItemIndicator>
          <span className="col-start-2">{children as React.ReactNode}</span>
        </>
      )}
    </MenuCheckboxItemPart>
  );
}

function MenuRadioGroup(
  props: React.ComponentProps<typeof MenuRadioGroupPart>,
) {
  return <MenuRadioGroupPart data-slot="menu-radio-group" {...props} />;
}

function MenuRadioItem({
  className,
  children,
  closeOnClick,
  closeOnSelect,
  ...props
}: React.ComponentProps<typeof MenuRadioItemPart> & {
  closeOnClick?: boolean;
}) {
  return (
    <MenuRadioItemPart
      className={cn(
        "grid min-h-8 in-data-[side=none]:min-w-[calc(var(--anchor-width)+1.25rem)] cursor-default grid-cols-[1rem_1fr] items-center gap-2 rounded-sm py-1 ps-2 pe-4 pointer-coarse:text-base text-ui text-foreground outline-none data-disabled:pointer-events-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:opacity-64 sm:min-h-7 [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className,
      )}
      closeOnSelect={closeOnSelect ?? closeOnClick}
      data-slot="menu-radio-item"
      {...props}
    >
      <MenuItemIndicator className="col-start-1">
        <svg
          fill="none"
          height="24"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2"
          viewBox="0 0 24 24"
          width="24"
          xmlns="http://www.w3.org/2000/svg"
        >
          <title>Check</title>
          <path d="M5.252 12.7 10.2 18.63 18.748 5.37" />
        </svg>
      </MenuItemIndicator>
      <span className="col-start-2">{children as React.ReactNode}</span>
    </MenuRadioItemPart>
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

function MenuShortcut({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      className={cn(
        "ms-auto font-medium font-sans text-muted-foreground/72 text-xs tracking-widest",
        className,
      )}
      data-slot="menu-shortcut"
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
  Menu,
  Menu as DropdownMenu,
  MenuCheckboxItem,
  MenuCheckboxItem as DropdownMenuCheckboxItem,
  MenuGroup,
  MenuGroup as DropdownMenuGroup,
  MenuGroupLabel,
  MenuGroupLabel as DropdownMenuLabel,
  MenuItem,
  MenuItem as DropdownMenuItem,
  MenuPopup,
  MenuPopup as DropdownMenuContent,
  MenuRadioGroup,
  MenuRadioGroup as DropdownMenuRadioGroup,
  MenuRadioItem,
  MenuRadioItem as DropdownMenuRadioItem,
  MenuSeparator as DropdownMenuSeparator,
  MenuShortcut as DropdownMenuShortcut,
  MenuSub as DropdownMenuSub,
  MenuSubPopup as DropdownMenuSubContent,
  MenuSubTrigger as DropdownMenuSubTrigger,
  MenuTrigger,
  MenuTrigger as DropdownMenuTrigger,
};
