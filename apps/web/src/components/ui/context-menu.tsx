import {
  MenuCheckboxItem as MenuCheckboxItemPart,
  MenuContent as MenuContentPart,
  MenuContextTrigger as MenuContextTriggerPart,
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
} from "@ui-sdk/react/menu";
import { CheckIcon, ChevronRightIcon, CircleIcon } from "lucide-react";
import * as React from "react";

import { useOverlayPopupSurface } from "@/components/ui/overlay-layer";
import { renderWithSlot } from "@/components/ui/render-element";
import { cn } from "@/lib/cn";

function ContextMenu({
  modal = true,
  ...props
}: React.ComponentProps<typeof MenuRoot>) {
  // Same incumbent default as ui/menu: Base UI menus were fully modal, the
  // SDK's default is only `modal="pointer"` and leaves the page hoverable.
  return <MenuRoot data-slot="context-menu" modal={modal} {...props} />;
}

function ContextMenuTrigger({
  asChild,
  children,
  render,
  ...props
}: React.ComponentProps<typeof MenuContextTriggerPart> & {
  asChild?: boolean;
}) {
  const resolvedRender =
    asChild && React.isValidElement(children) ? children : render;
  return (
    <MenuContextTriggerPart
      data-slot="context-menu-trigger"
      render={resolvedRender}
      {...props}
    >
      {asChild ? undefined : children}
    </MenuContextTriggerPart>
  );
}

function ContextMenuGroup(props: React.ComponentProps<typeof MenuGroupPart>) {
  return <MenuGroupPart data-slot="context-menu-group" {...props} />;
}

function ContextMenuRadioGroup(
  props: React.ComponentProps<typeof MenuRadioGroupPart>,
) {
  return <MenuRadioGroupPart data-slot="context-menu-radio-group" {...props} />;
}

function ContextMenuSub(props: React.ComponentProps<typeof MenuSubPart>) {
  return <MenuSubPart data-slot="context-menu-sub" {...props} />;
}

function ContextMenuContent({
  className,
  sideOffset = 2,
  align = "start",
  side = "bottom",
  alignOffset = 0,
  anchor,
  children,
  render,
  popupSlot = "context-menu-content",
  ...props
}: React.ComponentProps<typeof MenuContentPart> & { popupSlot?: string }) {
  // Positioner slot on the SDK content part (the top-layer element); the
  // incumbent content slot stays on the visual box (see menu.tsx).
  const popupRef = useOverlayPopupSurface();
  return (
    <MenuContentPart
      align={align}
      alignOffset={alignOffset}
      anchor={anchor}
      className="relative z-50 flex not-[class*='w-']:min-w-32 origin-(--transform-origin) overflow-visible p-0 text-popover-foreground outline-none transition-[scale,opacity,transform] duration-150 ease-out [--popup-available-height:var(--available-height)] data-starting-style:scale-98 data-ending-style:scale-98 data-starting-style:opacity-0 data-ending-style:opacity-0 data-[side=top]:data-starting-style:translate-y-1 data-[side=bottom]:data-starting-style:-translate-y-1 data-[side=left]:data-starting-style:translate-x-1 data-[side=right]:data-starting-style:-translate-x-1"
      data-slot={`${popupSlot}-positioner`}
      render={renderWithSlot(`${popupSlot}-positioner`, render, popupRef)}
      side={side}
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

function ContextMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: React.ComponentProps<typeof MenuSubTriggerPart> & { inset?: boolean }) {
  return (
    <MenuSubTriggerPart
      className={cn(
        "flex min-h-8 items-center gap-2 rounded-sm px-2 py-1 text-base text-foreground outline-none data-disabled:pointer-events-none data-highlighted:bg-accent data-open:bg-accent data-inset:ps-8 data-highlighted:text-accent-foreground data-open:text-accent-foreground data-disabled:opacity-64 sm:min-h-7 sm:text-sm [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none",
        className,
      )}
      data-inset={inset}
      data-slot="context-menu-sub-trigger"
      {...props}
    >
      {children as React.ReactNode}
      <ChevronRightIcon className="-me-0.5 ms-auto opacity-80" />
    </MenuSubTriggerPart>
  );
}

function ContextMenuSubContent({
  className,
  sideOffset = 0,
  align = "start",
  alignOffset = -5,
  ...props
}: React.ComponentProps<typeof MenuContentPart>) {
  return (
    <ContextMenuContent
      align={align}
      alignOffset={alignOffset}
      className={className}
      popupSlot="context-menu-sub-content"
      side="inline-end"
      sideOffset={sideOffset}
      {...props}
    />
  );
}

function ContextMenuItem({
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
        "[&>svg]:-mx-0.5 flex min-h-8 cursor-default select-none items-center gap-2 rounded-sm px-2 py-1 text-base text-foreground outline-none data-disabled:pointer-events-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-inset:ps-8 data-disabled:opacity-64 sm:min-h-7 sm:text-sm [&>svg:not([class*='opacity-'])]:opacity-80 [&>svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        variant === "destructive" && "text-destructive",
        className,
      )}
      data-inset={inset}
      data-slot="context-menu-item"
      closeOnSelect={closeOnSelect ?? closeOnClick}
      onSelect={(event) => {
        onSelect?.(event);
        onClick?.(event);
      }}
      {...props}
    />
  );
}

function ContextMenuCheckboxItem({
  className,
  children,
  checked,
  closeOnClick,
  closeOnSelect,
  value,
  ...props
}: Omit<React.ComponentProps<typeof MenuCheckboxItemPart>, "value"> & {
  closeOnClick?: boolean;
  value?: string;
}) {
  const generatedValue = React.useId();
  return (
    <MenuCheckboxItemPart
      checked={checked}
      className={cn(
        "grid min-h-8 in-data-[side=none]:min-w-[calc(var(--anchor-width)+1.25rem)] cursor-default grid-cols-[1rem_1fr] items-center gap-2 rounded-sm py-1 ps-2 pe-4 text-base text-foreground outline-none data-disabled:pointer-events-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:opacity-64 sm:min-h-7 sm:text-sm [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className,
      )}
      closeOnSelect={closeOnSelect ?? closeOnClick}
      data-slot="context-menu-checkbox-item"
      value={value ?? generatedValue}
      {...props}
    >
      <MenuItemIndicator className="col-start-1">
        <CheckIcon />
      </MenuItemIndicator>
      <div className="col-start-2 inline-flex items-center gap-2">
        {children as React.ReactNode}
      </div>
    </MenuCheckboxItemPart>
  );
}

function ContextMenuRadioItem({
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
        "grid min-h-8 in-data-[side=none]:min-w-[calc(var(--anchor-width)+1.25rem)] cursor-default grid-cols-[1rem_1fr] items-center gap-2 rounded-sm py-1 ps-2 pe-4 text-base text-foreground outline-none data-disabled:pointer-events-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:opacity-64 sm:min-h-7 sm:text-sm [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className,
      )}
      closeOnSelect={closeOnSelect ?? closeOnClick}
      data-slot="context-menu-radio-item"
      {...props}
    >
      <MenuItemIndicator className="col-start-1">
        <CircleIcon className="size-2 fill-current" />
      </MenuItemIndicator>
      <div className="col-start-2 inline-flex items-center gap-2">
        {children as React.ReactNode}
      </div>
    </MenuRadioItemPart>
  );
}

function ContextMenuLabel({
  className,
  inset,
  render,
  ...props
}: React.ComponentProps<typeof MenuGroupLabelPart> & { inset?: boolean }) {
  return (
    <MenuGroupLabelPart
      className={cn(
        "px-2 py-1.5 font-medium text-muted-foreground text-xs data-inset:ps-8",
        className,
      )}
      data-inset={inset}
      data-slot="context-menu-label"
      render={renderWithSlot("context-menu-label", render)}
      {...props}
    />
  );
}

function ContextMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof MenuSeparatorPart>) {
  return (
    <MenuSeparatorPart
      className={cn("mx-2 my-1 h-px bg-border", className)}
      data-slot="context-menu-separator"
      {...props}
    />
  );
}

export {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
};
