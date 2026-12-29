import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";

/** The ticket page's reading column, shared so nothing moves when it loads. */
export const TICKET_COLUMN =
  "mx-auto w-full max-w-2xl px-4 pt-4 pb-16 lg:box-content lg:w-auto lg:px-8 lg:pt-8";

export function TaskDetailsSkeleton() {
  return (
    <div className={cn("flex flex-col gap-6", TICKET_COLUMN)}>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-7 w-3/4" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
      </div>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-4 w-20" />
        {["row-1", "row-2", "row-3"].map((row) => (
          <div key={row} className="flex items-center gap-3">
            <Skeleton className="size-6 rounded-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ))}
        <Skeleton className="h-20 w-full rounded-lg" />
      </div>
    </div>
  );
}

export function TaskPropertiesSidebarSkeleton() {
  return (
    <div className="flex flex-wrap gap-2 p-2 lg:flex-col lg:p-3">
      {["row-1", "row-2", "row-3", "row-4", "row-5"].map((row) => (
        <Skeleton key={row} className="h-7 w-24 lg:w-full" />
      ))}
    </div>
  );
}
