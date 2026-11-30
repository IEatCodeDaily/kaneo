import { Link } from "@tanstack/react-router";
import { GitBranchIcon, LayoutGridIcon, TableIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

/**
 * A resource linked to an initiative, as the page reads it. A link gives
 * context; it grants no access and counts toward no progress.
 */
export type ResourceRow = {
  id: string;
  resourceId: string;
  name: string;
  slug: string | null;
  resourceType: "board" | "repo" | "table";
  relationship: "context" | "supporting";
  note: string | null;
};

/** Where a linked resource opens. */
export function resourceTarget(
  row: Pick<ResourceRow, "resourceType" | "slug" | "resourceId">,
  organizationSlug: string,
) {
  const slug = row.slug ?? row.resourceId;
  if (row.resourceType === "board") {
    return {
      to: "/dashboard/organization/$organizationSlug/board/$boardSlug",
      params: { organizationSlug, boardSlug: slug },
    };
  }
  if (row.resourceType === "repo") {
    return {
      to: "/dashboard/organization/$organizationSlug/repo/$repoId",
      params: { organizationSlug, repoId: slug },
    };
  }
  return {
    to: "/dashboard/organization/$organizationSlug/table/$tableId",
    params: { organizationSlug, tableId: slug },
  };
}

const ICONS = {
  board: LayoutGridIcon,
  repo: GitBranchIcon,
  table: TableIcon,
} as const;

/** One linked resource: what it is called, then what it is and why it is here. */
export function ResourceItem({
  row,
  organizationSlug,
}: {
  row: ResourceRow;
  organizationSlug: string;
}) {
  const { t } = useTranslation();
  const Icon = ICONS[row.resourceType];
  return (
    <li data-slot="resource-item">
      <Link
        {...resourceTarget(row, organizationSlug)}
        className="flex min-h-11 items-center gap-2 py-1 text-sm font-medium hover:underline sm:min-h-0"
        title={row.note ?? undefined}
      >
        <Icon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate">{row.name}</span>
          <span className="block truncate text-xs font-normal text-muted-foreground">
            {t(`work:${row.resourceType}`)} · {t(`work:${row.relationship}`)}
          </span>
        </span>
      </Link>
    </li>
  );
}
