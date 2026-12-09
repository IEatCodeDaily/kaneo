import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** Nothing to list: one muted line, as the approved set draws it. */
export function WorkEmpty({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <p
      data-slot="work-empty"
      className={cn("py-2 text-sm text-muted-foreground", className)}
    >
      {children}
    </p>
  );
}
