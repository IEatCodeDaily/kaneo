"use client";

import {
  ScrollAreaCorner,
  ScrollArea as ScrollAreaPrimitive,
  ScrollAreaScrollbar,
  ScrollAreaThumb,
  ScrollAreaViewport,
} from "@ui-sdk/react/scroll-area";
import type { ComponentProps } from "react";

import { cn } from "@/lib/cn";

// ponytail: no `ScrollAreaContent` between the viewport and the children. The
// SDK part sets `min-width: fit-content` while a horizontal scrollbar is
// mounted (this wrapper always mounts one), which would stop `truncate` rows
// from shrinking to the viewport. Add it if a consumer ever needs the content
// box itself, e.g. to read `data-overflow-y` off it.
function ScrollArea({
  className,
  children,
  scrollFade = false,
  scrollbarGutter = false,
  ...props
}: Omit<ComponentProps<typeof ScrollAreaPrimitive>, "className"> & {
  className?: string;
  scrollFade?: boolean;
  scrollbarGutter?: boolean;
}) {
  return (
    <ScrollAreaPrimitive
      className={cn("size-full min-h-0", className)}
      {...props}
    >
      <ScrollAreaViewport
        className={cn(
          "h-full overscroll-contain rounded-[inherit] outline-none transition-shadows focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background data-has-overflow-x:overscroll-x-contain",
          // The SDK writes the overflow variables on the root and registers
          // them non-inherited, so the viewport that draws the mask takes them
          // back with `inherit`.
          scrollFade &&
            "mask-t-from-[calc(100%-min(var(--fade-size),var(--scroll-area-overflow-y-start)))] mask-b-from-[calc(100%-min(var(--fade-size),var(--scroll-area-overflow-y-end)))] mask-l-from-[calc(100%-min(var(--fade-size),var(--scroll-area-overflow-x-start)))] mask-r-from-[calc(100%-min(var(--fade-size),var(--scroll-area-overflow-x-end)))] [--fade-size:1.5rem] [--scroll-area-overflow-x-end:inherit] [--scroll-area-overflow-x-start:inherit] [--scroll-area-overflow-y-end:inherit] [--scroll-area-overflow-y-start:inherit]",
          scrollbarGutter &&
            "data-has-overflow-y:pe-2.5 data-has-overflow-x:pb-2.5",
        )}
        data-slot="scroll-area-viewport"
        // Base UI named these `data-has-overflow-*`; the SDK says
        // `data-overflow-*`. Combobox, autocomplete and command key their
        // gutter padding on the old names, so the viewport keeps them.
        render={(viewportProps, state) => (
          <div
            {...viewportProps}
            data-has-overflow-x={state.overflowX ? "" : undefined}
            data-has-overflow-y={state.overflowY ? "" : undefined}
          />
        )}
      >
        {children}
      </ScrollAreaViewport>
      <ScrollBar orientation="vertical" />
      <ScrollBar orientation="horizontal" />
      <ScrollAreaCorner data-slot="scroll-area-corner" />
    </ScrollAreaPrimitive>
  );
}

function ScrollBar({
  className,
  orientation = "vertical",
  ...props
}: Omit<ComponentProps<typeof ScrollAreaScrollbar>, "className"> & {
  className?: string;
}) {
  return (
    <ScrollAreaScrollbar
      className={cn(
        "m-1 flex opacity-0 transition-opacity delay-300 data-[orientation=horizontal]:h-1.5 data-[orientation=vertical]:w-1.5 data-[orientation=horizontal]:flex-col data-hovering:opacity-100 data-scrolling:opacity-100 data-hovering:delay-0 data-scrolling:delay-0 data-hovering:duration-100 data-scrolling:duration-100",
        className,
      )}
      data-slot="scroll-area-scrollbar"
      orientation={orientation}
      {...props}
    >
      <ScrollAreaThumb
        className="relative flex-1 rounded-full bg-foreground/20"
        data-slot="scroll-area-thumb"
      />
    </ScrollAreaScrollbar>
  );
}

export { ScrollArea };
