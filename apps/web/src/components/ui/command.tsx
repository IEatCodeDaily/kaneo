"use client";

import {
  Dialog as CommandDialogPrimitive,
  DialogBackdrop as CommandDialogPrimitiveBackdrop,
  DialogContent as CommandDialogPrimitiveContent,
} from "@ui-sdk/react/dialog";
import { SearchIcon } from "lucide-react";
import type * as React from "react";
import {
  Autocomplete,
  AutocompleteCollection,
  AutocompleteEmpty,
  AutocompleteGroup,
  AutocompleteGroupLabel,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompleteSeparator,
} from "@/components/ui/autocomplete";
import {
  OverlayLayerScope,
  overlayContainer,
  renderOverlayPopup,
  useOverlayPopupLayer,
} from "@/components/ui/overlay-layer";
import { partSlot, renderWithSlot } from "@/components/ui/render-element";
import { cn } from "@/lib/cn";

function CommandDialog({
  container,
  ...props
}: React.ComponentProps<typeof CommandDialogPrimitive>) {
  return (
    <CommandDialogPrimitive
      container={overlayContainer(container)}
      {...props}
    />
  );
}

function CommandDialogBackdrop({
  className,
  render,
  ...props
}: React.ComponentProps<typeof CommandDialogPrimitiveBackdrop>) {
  return (
    <CommandDialogPrimitiveBackdrop
      className={cn(
        "fixed inset-0 z-50 bg-black/32 backdrop-blur-sm transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0",
        className,
      )}
      render={renderWithSlot("command-dialog-backdrop", render)}
      {...props}
    />
  );
}

// Same contract as the other modal popups (ui/overlay.ts): no `className`.
// `lg` is the fixed-height two-pane picker.
const commandDialogSizes = { md: "max-w-xl", lg: "h-105 max-w-3xl" };

function CommandDialogPopup({
  children,
  instant = false,
  size = "md",
  render,
  ...props
}: Omit<
  React.ComponentProps<typeof CommandDialogPrimitiveContent>,
  "className" | "children"
> & {
  children?: React.ReactNode;
  instant?: boolean;
  size?: keyof typeof commandDialogSizes;
}) {
  const layer = useOverlayPopupLayer();
  const popupSlot = partSlot(
    props as Record<string, unknown>,
    "command-dialog-popup",
  );
  if (!layer.ready) {
    return null;
  }
  return (
    <>
      <CommandDialogBackdrop
        className={cn(
          instant &&
            "transition-none data-starting-style:opacity-100 data-ending-style:opacity-100",
        )}
      />
      <CommandDialogPrimitiveContent
        render={renderOverlayPopup(popupSlot, render, layer)}
        {...props}
        className={cn(
          "fixed inset-x-0 bottom-auto top-[max(--spacing(4),4vh)] z-50 mx-auto flex max-h-105 min-h-0 w-[calc(100dvw-2rem)] min-w-0 scale-[calc(1-0.1*var(--kaneo-dialog-stack))] flex-col rounded-2xl border bg-popover not-dark:bg-clip-padding text-popover-foreground opacity-[calc(1-0.1*var(--kaneo-dialog-stack))] shadow-lg/5 outline-none transition-[scale,opacity,translate] duration-200 ease-out will-change-transform [translate:0px_calc(-1.25rem_*_var(--kaneo-dialog-stack)_+_var(--dialog-slide-y,0px))] before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-2xl)-1px)] before:bg-muted/72 before:shadow-[0_1px_--theme(--color-black/4%)] data-nested:data-ending-style:[--dialog-slide-y:2rem] data-nested:data-starting-style:[--dialog-slide-y:2rem] data-nested-open:origin-top data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 **:data-[slot=scroll-area-viewport]:data-has-overflow-y:pe-1 sm:top-[10vh] dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
          commandDialogSizes[size],
          instant &&
            "transition-none data-starting-style:scale-100 data-starting-style:opacity-100 data-ending-style:scale-100 data-ending-style:opacity-100",
        )}
      >
        <OverlayLayerScope node={layer.node} parent={layer.parent}>
          {children}
        </OverlayLayerScope>
      </CommandDialogPrimitiveContent>
    </>
  );
}

function Command({
  autoHighlight = "always",
  keepHighlight = true,
  ...props
}: React.ComponentProps<typeof Autocomplete>) {
  return (
    <Autocomplete
      autoHighlight={autoHighlight}
      inline
      keepHighlight={keepHighlight}
      open
      {...props}
    />
  );
}

function CommandInput({
  className,
  placeholder = undefined,
  ...props
}: React.ComponentProps<typeof AutocompleteInput>) {
  return (
    <div className="px-2.5 py-1.5">
      <AutocompleteInput
        autoFocus
        className={cn(
          "border-transparent! bg-transparent! shadow-none before:hidden has-focus-visible:ring-0",
          className,
        )}
        placeholder={placeholder}
        size="lg"
        startAddon={<SearchIcon />}
        {...props}
      />
    </div>
  );
}

function CommandList({
  className,
  ...props
}: React.ComponentProps<typeof AutocompleteList>) {
  return (
    <AutocompleteList
      className={cn("not-empty:scroll-py-2 not-empty:p-2", className)}
      data-slot="command-list"
      {...props}
    />
  );
}

function CommandEmpty({
  className,
  ...props
}: React.ComponentProps<typeof AutocompleteEmpty>) {
  return (
    <AutocompleteEmpty
      className={cn("not-empty:py-6", className)}
      data-slot="command-empty"
      {...props}
    />
  );
}

function CommandPanel({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "-mx-px not-has-[+[data-slot=command-footer]]:-mb-px relative min-h-0 rounded-t-xl not-has-[+[data-slot=command-footer]]:rounded-b-2xl border border-b-0 bg-popover bg-clip-padding shadow-xs/5 [clip-path:inset(0_1px)] not-has-[+[data-slot=command-footer]]:[clip-path:inset(0_1px_1px_1px_round_0_0_calc(var(--radius-2xl)-1px)_calc(var(--radius-2xl)-1px))] before:pointer-events-none before:absolute before:inset-0 before:rounded-t-[calc(var(--radius-xl)-1px)] **:data-[slot=scroll-area-scrollbar]:mt-2",
        // The className was previously destructured and DROPPED, so callers
        // could not constrain the panel — palette content overflowed dialogs.
        className,
      )}
      {...props}
    />
  );
}

function CommandGroup({
  className,
  ...props
}: React.ComponentProps<typeof AutocompleteGroup>) {
  return (
    <AutocompleteGroup
      className={className}
      data-slot="command-group"
      {...props}
    />
  );
}

function CommandGroupLabel({
  className,
  ...props
}: React.ComponentProps<typeof AutocompleteGroupLabel>) {
  return (
    <AutocompleteGroupLabel
      className={className}
      data-slot="command-group-label"
      {...props}
    />
  );
}

function CommandCollection({
  ...props
}: React.ComponentProps<typeof AutocompleteCollection>) {
  return <AutocompleteCollection data-slot="command-collection" {...props} />;
}

function CommandItem({
  className,
  ...props
}: React.ComponentProps<typeof AutocompleteItem>) {
  return (
    <AutocompleteItem
      className={cn("py-1.5", className)}
      data-slot="command-item"
      {...props}
    />
  );
}

function CommandSeparator({
  className,
  ...props
}: React.ComponentProps<typeof AutocompleteSeparator>) {
  return (
    <AutocompleteSeparator
      className={cn("my-2", className)}
      data-slot="command-separator"
      {...props}
    />
  );
}

function CommandShortcut({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      className={cn(
        "ms-auto font-medium font-sans text-muted-foreground/72 text-xs tracking-widest",
        className,
      )}
      data-slot="command-shortcut"
      {...props}
    />
  );
}

function CommandFooter(props: Omit<React.ComponentProps<"div">, "className">) {
  return (
    <div
      data-slot="command-footer"
      {...props}
      className="flex items-center justify-between gap-2 rounded-b-[calc(var(--radius-2xl)-1px)] border-t px-5 py-3 text-muted-foreground text-xs"
    />
  );
}

export {
  Command,
  CommandCollection,
  CommandDialog,
  CommandDialogPopup,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  CommandPanel,
  CommandSeparator,
  CommandShortcut,
};
