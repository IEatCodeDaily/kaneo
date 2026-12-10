"use client";

import { Dialog as CommandDialogPrimitive } from "@base-ui/react/dialog";
import {
  CommandEmpty as CommandEmptyPrimitive,
  CommandGroupLabel as CommandGroupLabelPrimitive,
  CommandGroup as CommandGroupPrimitive,
  CommandInput as CommandInputPrimitive,
  CommandItem as CommandItemPrimitive,
  CommandList as CommandListPrimitive,
  Command as CommandPrimitive,
  CommandSeparator as CommandSeparatorPrimitive,
} from "@ui-sdk/react/command";
import { SearchIcon } from "lucide-react";
import type * as React from "react";
import { cn } from "@/lib/cn";

const CommandDialog = CommandDialogPrimitive.Root;

const CommandDialogPortal = CommandDialogPrimitive.Portal;

function CommandDialogBackdrop({
  className,
  ...props
}: CommandDialogPrimitive.Backdrop.Props) {
  return (
    <CommandDialogPrimitive.Backdrop
      className={cn(
        "fixed inset-0 z-50 bg-black/32 backdrop-blur-sm transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0",
        className,
      )}
      data-slot="command-dialog-backdrop"
      {...props}
    />
  );
}

function CommandDialogViewport({
  className,
  ...props
}: CommandDialogPrimitive.Viewport.Props) {
  return (
    <CommandDialogPrimitive.Viewport
      className={cn(
        "fixed inset-0 z-50 flex flex-col items-center px-4 py-[max(--spacing(4),4vh)] sm:py-[10vh]",
        className,
      )}
      data-slot="command-dialog-viewport"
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
  ...props
}: Omit<CommandDialogPrimitive.Popup.Props, "className"> & {
  instant?: boolean;
  size?: keyof typeof commandDialogSizes;
}) {
  return (
    <CommandDialogPortal>
      <CommandDialogBackdrop
        className={cn(
          instant &&
            "transition-none data-starting-style:opacity-100 data-ending-style:opacity-100",
        )}
      />
      <CommandDialogViewport>
        <CommandDialogPrimitive.Popup
          data-slot="command-dialog-popup"
          {...props}
          className={cn(
            "-translate-y-[calc(1.25rem*var(--nested-dialogs))] relative row-start-2 flex max-h-105 min-h-0 w-full min-w-0 scale-[calc(1-0.1*var(--nested-dialogs))] flex-col rounded-2xl border bg-popover not-dark:bg-clip-padding text-popover-foreground opacity-[calc(1-0.1*var(--nested-dialogs))] shadow-lg/5 outline-none transition-[scale,opacity,translate] duration-200 ease-out will-change-transform before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-2xl)-1px)] before:bg-muted/72 before:shadow-[0_1px_--theme(--color-black/4%)] data-nested:data-ending-style:translate-y-8 data-nested:data-starting-style:translate-y-8 data-nested-dialog-open:origin-top data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 **:data-[slot=scroll-area-viewport]:data-has-overflow-y:pe-1 dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
            commandDialogSizes[size],
            instant &&
              "transition-none data-starting-style:scale-100 data-starting-style:opacity-100 data-ending-style:scale-100 data-ending-style:opacity-100",
          )}
        >
          {children}
        </CommandDialogPrimitive.Popup>
      </CommandDialogViewport>
    </CommandDialogPortal>
  );
}

// The SDK root renders a div where the Base UI root rendered nothing;
// `contents` keeps the popup's flex layout working unchanged. The filter
// defaults to "contains", the incumbent Base UI default (the SDK's own
// default is fuzzy). Items render as markup (CommandItem children); groups
// and separators hide themselves while filtering leaves them empty.
function Command({
  autoHighlight = true,
  filter = "contains",
  ...props
}: React.ComponentProps<typeof CommandPrimitive>) {
  return (
    <CommandPrimitive
      autoHighlight={autoHighlight}
      className="contents"
      filter={filter}
      {...props}
    />
  );
}

function CommandInput({
  className,
  placeholder = undefined,
  ...props
}: React.ComponentProps<typeof CommandInputPrimitive>) {
  return (
    <div className="px-2.5 py-1.5">
      <div className="relative">
        <div
          aria-hidden="true"
          className="[&_svg]:-mx-0.5 pointer-events-none absolute inset-y-0 start-px z-10 flex items-center ps-[calc(--spacing(3)-1px)] opacity-80 [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4"
          data-slot="command-start-addon"
        >
          <SearchIcon />
        </div>
        <CommandInputPrimitive
          autoFocus
          className={cn(
            "h-9.5 w-full min-w-0 ps-[calc(--spacing(8.5)-1px)] pe-[calc(--spacing(3)-1px)] leading-9.5 rounded-[inherit] outline-none placeholder:text-muted-foreground/72 sm:h-8.5 sm:ps-[calc(--spacing(8)-1px)] sm:leading-8.5 border-transparent! bg-transparent! shadow-none before:hidden has-focus-visible:ring-0",
            className,
          )}
          placeholder={placeholder}
          {...props}
        />
      </div>
    </div>
  );
}

function CommandList({
  className,
  ...props
}: React.ComponentProps<typeof CommandListPrimitive>) {
  return (
    <CommandListPrimitive
      className={cn("not-empty:scroll-py-2 not-empty:p-2", className)}
      data-slot="command-list"
      {...props}
    />
  );
}

function CommandEmpty({
  className,
  ...props
}: React.ComponentProps<typeof CommandEmptyPrimitive>) {
  return (
    <CommandEmptyPrimitive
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
}: React.ComponentProps<typeof CommandGroupPrimitive>) {
  return (
    <CommandGroupPrimitive
      className={className}
      data-slot="command-group"
      {...props}
    />
  );
}

function CommandGroupLabel({
  className,
  ...props
}: React.ComponentProps<typeof CommandGroupLabelPrimitive>) {
  return (
    <CommandGroupLabelPrimitive
      className={className}
      data-slot="command-group-label"
      {...props}
    />
  );
}

// The SDK runs a command through `onSelect`; the wrapper keeps the DOM-ish
// `onClick` name the consumers already use so Enter and the item shortcut
// trigger the same handler a pointer press does.
function CommandItem({
  className,
  onClick,
  ...props
}: React.ComponentProps<typeof CommandItemPrimitive> & {
  onClick?: React.MouseEventHandler<HTMLDivElement>;
}) {
  return (
    <CommandItemPrimitive
      className={cn("py-1.5", className)}
      data-slot="command-item"
      onSelect={onClick}
      {...props}
    />
  );
}

function CommandSeparator({
  className,
  ...props
}: React.ComponentProps<typeof CommandSeparatorPrimitive>) {
  return (
    <CommandSeparatorPrimitive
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
