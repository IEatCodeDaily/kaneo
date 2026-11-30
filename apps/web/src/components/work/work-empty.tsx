import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** Nothing to list: a ringed icon and one line that says so. */
export function WorkEmpty({
  icon,
  children,
  className,
}: {
  icon: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-slot="work-empty"
      className={cn(
        "flex min-h-64 flex-col items-center justify-center gap-2 border-t border-border px-4 py-6 text-center text-muted-foreground",
        className,
      )}
    >
      <span className="flex size-9 items-center justify-center rounded-full border border-border [&_svg]:size-4">
        {icon}
      </span>
      <p className="text-sm font-medium text-foreground">{children}</p>
    </div>
  );
}
