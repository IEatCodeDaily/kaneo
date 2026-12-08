"use client";

import { mergeProps, type PartProps } from "@ui-sdk/react/primitive";
import { cn } from "@/lib/cn";
import { renderElement } from "./render-element";

function Label({ className, render, ...props }: PartProps<"label">) {
  const defaultProps = {
    className: cn(
      "inline-flex items-center gap-2 text-base/4.5 sm:text-sm/4 font-medium text-foreground",
      className,
    ),
    "data-slot": "label",
  };

  return renderElement("label", mergeProps(defaultProps, props), render);
}

export { Label };
