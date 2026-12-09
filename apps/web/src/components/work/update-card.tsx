import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { formatRelativeTime } from "@/lib/format";
import { detailRoute, projectRoute } from "./work-routes";
import { WorkHealth } from "./work-status";

/**
 * What an update's card reads. Structural on purpose: it is what the card
 * needs, not the API's whole row. An update is about an initiative, a project
 * or a milestone; a milestone's card opens its project, as a milestone has no
 * page of its own.
 */
export type UpdateRow = {
  kind: "initiative" | "project" | "milestone";
  /** The thing the update is about. */
  id: string;
  name: string;
  slug: string | null;
  updateId: string;
  content: string;
  health: string | null;
  createdAt: string;
  authorName: string | null;
};

/**
 * One update: what it is about and how that thing stands, who wrote it and
 * when, then what they wrote.
 */
export function UpdateCard({
  row,
  organizationSlug,
  now,
  className,
}: {
  row: UpdateRow;
  organizationSlug: string;
  /** The moment "now" is measured from; tests pass a fixed one. */
  now?: Date;
  className?: string;
}) {
  const { t } = useTranslation();
  const target =
    row.kind === "initiative"
      ? {
          to: detailRoute,
          params: { organizationSlug, initiativeSlug: row.slug },
        }
      : {
          to: projectRoute,
          params: { organizationSlug, projectSlug: row.slug },
        };
  return (
    <li data-slot="update-card" className={cn("py-3", className)}>
      <div className="flex min-w-0 items-center gap-2">
        {row.slug ? (
          <Link
            {...target}
            className="inline-flex min-h-11 min-w-0 items-center text-sm font-medium hover:underline sm:min-h-0"
          >
            <span className="min-w-0 truncate">{row.name}</span>
          </Link>
        ) : (
          <span className="inline-flex min-h-11 min-w-0 items-center text-sm font-medium sm:min-h-0">
            <span className="min-w-0 truncate">{row.name}</span>
          </span>
        )}
        <span className="flex-1" />
        <WorkHealth health={row.health} iconOnly />
      </div>
      <p className="mt-1 truncate text-xs text-muted-foreground">
        {row.authorName ?? t("work:unknown")} ·{" "}
        <time dateTime={row.createdAt}>
          {formatRelativeTime(row.createdAt, undefined, now ?? new Date())}
        </time>
      </p>
      <p className="mt-1 whitespace-pre-wrap break-words text-ui leading-snug">
        {row.content}
      </p>
    </li>
  );
}
