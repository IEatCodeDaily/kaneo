"use client";

import {
  AvatarFallback as AvatarFallbackPart,
  AvatarImage as AvatarImagePart,
  Avatar as AvatarRoot,
} from "@ui-sdk/react/avatar";
import type * as React from "react";

import { cn } from "@/lib/utils";

type WithClassName<P> = Omit<P, "className"> & { className?: string };

function Avatar({
  className,
  ...props
}: WithClassName<React.ComponentProps<typeof AvatarRoot>>) {
  return (
    <AvatarRoot
      className={cn(
        "inline-flex size-8 shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-background align-middle font-medium text-xs",
        className,
      )}
      data-slot="avatar"
      {...props}
    />
  );
}

// The SDK image is a real <img> even before it loads: an empty src becomes
// "no src" so React 19 does not warn and the fallback stays visible.
function AvatarImage({
  className,
  src,
  ...props
}: WithClassName<React.ComponentProps<typeof AvatarImagePart>>) {
  return (
    <AvatarImagePart
      className={cn("size-full object-cover", className)}
      data-slot="avatar-image"
      src={src || undefined}
      {...props}
    />
  );
}

function AvatarFallback({
  className,
  ...props
}: WithClassName<React.ComponentProps<typeof AvatarFallbackPart>>) {
  return (
    <AvatarFallbackPart
      className={cn(
        "flex size-full items-center justify-center rounded-full bg-muted",
        className,
      )}
      data-slot="avatar-fallback"
      {...props}
    />
  );
}

export { Avatar, AvatarFallback, AvatarImage };
