"use client";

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
import {
  Dialog as CommandDialogPrimitive,
  DialogBackdrop as CommandDialogPrimitiveBackdrop,
  DialogContent as CommandDialogPrimitiveContent,
} from "@ui-sdk/react/dialog";
import { SearchIcon } from "lucide-react";
import * as React from "react";

import {
  OverlayLayerScope,
  overlayContainer,
  renderOverlayPopup,
  useOverlayPopupLayer,
} from "@/components/ui/overlay-layer";
import { partSlot, renderWithSlot } from "@/components/ui/render-element";
import { cn } from "@/lib/cn";

/*
 * This wave moved the command CONTENT onto the SDK `command` primitive, and
 * the merge restores wave 5's CommandDialog* chrome on the SDK dialog (its
 * scope: "the CommandDialog* chrome in command.tsx"). Content contract: the
 * root takes `query`/`onQueryChange` (the old `value`/`onValueChange` moved to
 * `mode="none"` consumers), `filter={false}` replaces `mode="none"`, and items
 * run through `onSelect` (click AND Enter), not `onClick`.
 */

/*
 * The SDK command part steps back one Escape at a time (clear the search
 * text, then pop a page) and preventDefaults the key while it has either —
 * which starves the SDK dialog around the list: the dialog's document-level
 * escape handler declines defaultPrevented keys, so a command dialog with
 * text in its input never closed. The incumbent dialog chrome closed on the
 * FIRST Escape whatever the query (the palette footer sells "Esc — Close"),
 * and kaneo command dialogs have no pages, so the chrome owns that key:
 * while this dialog is open, Escape inside the open command popup runs the
 * controlled close. Scoped by the SDK's own open-state attribute — keys
 * inside other surfaces (a picker portals to the body) never match — and
 * preventDefault keeps the dialog's document-level handler from closing the
 * same dialog twice. The document-level path keeps handling unprevented
 * Escape (focus outside the popup). An uncontrolled consumer (no
 * onOpenChange, or rendered closed) yields the key untouched. Known ceiling:
 * two command dialogs open at once would both close on one Escape — kaneo
 * never stacks them (the palette closes before it opens any surface).
 */
function CommandDialog({
  container,
  onOpenChange,
  open,
  ...props
}: React.ComponentProps<typeof CommandDialogPrimitive>) {
  const close = React.useCallback(
    (event: KeyboardEvent) => {
      if (onOpenChange) {
        onOpenChange(false, {
          reason: "escape-key",
          event,
          source: "keyboard",
          cancel() {},
          canceled: false,
        });
      }
    },
    [onOpenChange],
  );
  React.useEffect(() => {
    if (!close || !open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      const popups = document.querySelectorAll(
        '[data-slot="command-dialog-popup"][data-open]',
      );
      const popup = popups[popups.length - 1];
      if (
        !(popup instanceof Element) ||
        !(event.target instanceof Node) ||
        !popup.contains(event.target)
      ) {
        return;
      }
      event.preventDefault();
      close(event);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [close, open]);
  return (
    <CommandDialogPrimitive
      container={overlayContainer(container)}
      onOpenChange={onOpenChange}
      open={open}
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
  filter = "contains",
  ...props
}: React.ComponentProps<typeof CommandPrimitive>) {
  /*
   * The incumbent (Base UI list mode) filtered with its contains collator; the
   * SDK default is fuzzy, which reorders the highlight on non-contiguous
   * queries. Keep contains unless a consumer opts out (the palette passes
   * filter={false} — the old mode="none").
   */
  /*
   * `contents`: the SDK root renders a div where the Base UI root rendered
   * nothing. As a plain block it breaks the popup's flex chain (the panel's
   * flex-1) and the panel/footer sibling selectors (`not-has-[+[data-slot=
   * command-footer]]`), which detached the footer from the card.
   */
  return <CommandPrimitive className="contents" filter={filter} {...props} />;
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
          className="pointer-events-none absolute inset-y-0 start-px z-10 flex items-center ps-[calc(--spacing(3)-1px)] opacity-80"
          data-slot="command-start-addon"
        >
          <SearchIcon className="size-4.5 sm:size-4" />
        </div>
        <CommandInputPrimitive
          autoFocus
          className={cn(
            "h-9.5 w-full min-w-0 rounded-md bg-transparent ps-[calc(--spacing(8.5)-1px)] pe-2 text-ui leading-9.5 outline-none placeholder:text-muted-foreground sm:h-8.5 sm:ps-[calc(--spacing(8)-1px)] sm:leading-8.5",
            className,
          )}
          data-slot="command-input"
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
      data-slot="command-panel"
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
      className={cn("[[role=group]+&]:mt-1.5", className)}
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
      className={cn(
        "px-2 py-1.5 font-medium text-muted-foreground text-xs",
        className,
      )}
      data-slot="command-group-label"
      {...props}
    />
  );
}

function CommandItem({
  className,
  onClick,
  onSelect,
  ...props
}: React.ComponentProps<typeof CommandItemPrimitive>) {
  /*
   * The incumbent ran items through Base UI's press flow, so a consumer's
   * onClick fired for both pointer and Enter. The SDK's replacement is the
   * select flow; map the old prop onto it so both fire the handler exactly
   * once (onClick is no longer attached as a DOM listener).
   */
  return (
    <CommandItemPrimitive
      className={cn(
        // The incumbent row chrome lived on the deleted AutocompleteItem;
        // the SDK item part is unstyled, so the wrapper owns it all (the SDK
        // marks disabled items with aria-disabled, not data-disabled).
        "flex min-h-8 cursor-default select-none items-center rounded-sm px-2 py-1.5 text-base outline-none aria-disabled:pointer-events-none aria-disabled:opacity-64 data-highlighted:bg-accent data-highlighted:text-accent-foreground sm:min-h-7 sm:text-sm",
        className,
      )}
      data-slot="command-item"
      {...props}
      onSelect={
        onClick
          ? (event) => {
              onClick(event as unknown as React.MouseEvent<HTMLDivElement>);
            }
          : onSelect
      }
    />
  );
}

function CommandSeparator({
  className,
  ...props
}: React.ComponentProps<typeof CommandSeparatorPrimitive>) {
  return (
    <CommandSeparatorPrimitive
      className={cn("mx-2 my-2 h-px bg-border last:hidden", className)}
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
