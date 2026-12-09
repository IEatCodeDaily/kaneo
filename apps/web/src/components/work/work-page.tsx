import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * A page's header: its title, one line under it, a row of properties, and
 * what can be done here. The top bar above it carries the open item's path.
 */
export function WorkHeader({
  title,
  description,
  properties,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  properties?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    // one column on a phone, so the title and its line keep the whole width
    // and the actions take a row of their own; side by side from `sm`
    <div
      data-slot="work-header"
      className={cn(
        "flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4",
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        <h1 className="text-xl font-heading font-semibold">{title}</h1>
        {description && (
          <p className="mt-1 text-ui text-muted-foreground">{description}</p>
        )}
        {properties && (
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-ui tabular-nums">
            {properties}
          </div>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

/**
 * The one verdict line: the state, then the date, owner and health travelling
 * together in one group. A separator sits in the 16px gap left of its fact and
 * is clipped when a line starts there, so no line begins or ends on a "·".
 */
export function WorkVerdict({
  status,
  date,
  owner,
  health,
  className,
}: {
  status: ReactNode;
  date?: ReactNode;
  owner?: ReactNode;
  health?: ReactNode;
  className?: string;
}) {
  const facts = [
    { slot: "date", node: date },
    { slot: "owner", node: owner },
    { slot: "health", node: health },
  ].filter((fact) => Boolean(fact.node));
  return (
    <div
      data-slot="work-verdict"
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-1 overflow-hidden",
        "text-ui text-muted-foreground",
        className,
      )}
    >
      <span className="flex items-center gap-1 whitespace-nowrap">
        {status}
      </span>
      {facts.length > 0 && (
        <span
          data-slot="work-verdict-group"
          className="flex flex-wrap items-center gap-x-4 gap-y-1"
        >
          {facts.map((fact, index) => (
            <span
              key={fact.slot}
              className={cn(
                "relative flex items-center gap-1 whitespace-nowrap",
                index > 0 &&
                  "before:absolute before:inset-y-0 before:right-full " +
                    "before:flex before:w-4 before:items-center " +
                    "before:justify-center before:text-faint-foreground " +
                    "before:content-['·']",
              )}
            >
              {fact.node}
            </span>
          ))}
        </span>
      )}
    </div>
  );
}

/** One property of a header row: an icon in grey, then its value. */
export function WorkProperty({
  icon,
  children,
  title,
}: {
  icon: ReactNode;
  children: ReactNode;
  title?: string;
}) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5" title={title}>
      <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4">
        {icon}
      </span>
      <span className="min-w-0 truncate">{children}</span>
    </span>
  );
}

/** A section's bar: its name, its count, and room at the right for its tools. */
export function WorkSection({
  title,
  count,
  children,
  className,
}: {
  title: ReactNode;
  count?: number;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-slot="work-section"
      className={cn(
        "flex h-10 items-center gap-2 text-ui font-semibold",
        className,
      )}
    >
      <span>{title}</span>
      {count !== undefined && (
        <span className="font-normal text-muted-foreground tabular-nums">
          {count}
        </span>
      )}
      <span className="flex-1" />
      {children}
    </div>
  );
}
