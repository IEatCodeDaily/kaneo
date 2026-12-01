import { Link } from "@tanstack/react-router";
import {
  CircleDotIcon,
  FlagIcon,
  FolderKanbanIcon,
  MoreHorizontalIcon,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/cn";
import { UpdateCard, type UpdateRow } from "./update-card";
import { WorkDate } from "./work-date";
import { WorkHeader, WorkSection } from "./work-page";
import { detailRoute, projectRoute } from "./work-routes";
import { reasonTone, type Tone } from "./work-state";
import { WorkStat, WorkStats } from "./work-stats";
import { WorkReason } from "./work-status";

/**
 * One line of the digest: something that needs attention. Structural on
 * purpose: it is what the view reads, not the API's whole row.
 */
export type DigestRow = {
  kind: "initiative" | "project" | "milestone";
  id: string;
  name: string;
  slug: string | null;
  /** A milestone's project, named beside it. */
  projectName?: string | null;
  /** A project's initiative, when the viewer may see it. */
  initiative?: { id: string; name: string; slug: string } | null;
  targetDate: string | null;
  reasons: string[];
  /** How many tickets a milestone still holds open. */
  openCount?: number;
};

const RISK = ["at-risk", "off-track"];

/** A row's strongest colour: red over amber over grey. Several reasons may sit on one row. */
export function rowTone(row: DigestRow): Tone {
  const tones = row.reasons.map(reasonTone);
  if (tones.includes("red")) return "red";
  if (tones.includes("amber")) return "amber";
  return "gray";
}

const SEVERITY: Record<Tone, number> = {
  red: 0,
  amber: 1,
  gray: 2,
  green: 2,
  blue: 2,
};

/**
 * The worst first: what is off track or overdue, then what is at risk or due,
 * then what has gone quiet. Rows of the same weight keep the order given.
 */
export function bySeverity(rows: DigestRow[]) {
  return [...rows].sort((a, b) => SEVERITY[rowTone(a)] - SEVERITY[rowTone(b)]);
}

/** Every figure the tiles above the digest show, each a sum over the rows drawn. */
export function digestFigures(rows: DigestRow[]) {
  const withReason = (reason: string) =>
    rows.filter((row) => row.reasons.includes(reason)).length;
  const risk = rows.filter((row) =>
    row.reasons.some((reason) => RISK.includes(reason)),
  );
  return {
    attention: rows.length,
    overdue: withReason("overdue"),
    risk: risk.length,
    riskInitiatives: risk.filter((row) => row.kind === "initiative").length,
    riskProjects: risk.filter((row) => row.kind === "project").length,
    due: withReason("due"),
  };
}

/** How many updates the rail shows before "View all recent". */
export const RAIL_VISIBLE = 5;

const LEAD = {
  initiative: FlagIcon,
  project: FolderKanbanIcon,
  milestone: CircleDotIcon,
} as const;

export type DigestViewProps = {
  rows: DigestRow[];
  updates: UpdateRow[];
  organizationSlug: string;
  /** The moment "today" is measured from; tests pass a fixed one. */
  now?: Date;
};

/** The Digest: header, four tiles, the list of what needs attention, and the latest updates beside it. */
export function DigestView({
  rows,
  updates,
  organizationSlug,
  now,
}: DigestViewProps) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const [showAll, setShowAll] = useState(false);
  const figures = digestFigures(rows);
  // one segment per row, in the colour this tile is about
  const segments = (tone: (row: DigestRow) => Tone) => ({
    kind: "segments" as const,
    items: rows.map((row) => ({ tone: tone(row), title: row.name })),
  });
  const inRisk = (row: DigestRow) =>
    row.reasons.some((reason) => RISK.includes(reason));
  // the caption names each kind that is at risk, and adds up to the number above it
  const riskCaption = [
    figures.riskInitiatives
      ? t(
          figures.riskInitiatives === 1
            ? "work:countInitiatives_one"
            : "work:countInitiatives_other",
          { count: figures.riskInitiatives },
        )
      : null,
    figures.riskProjects
      ? t(
          figures.riskProjects === 1
            ? "work:countProjects_one"
            : "work:countProjects_other",
          { count: figures.riskProjects },
        )
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const shown = showAll ? updates : updates.slice(0, RAIL_VISIBLE);
  const ordered = bySeverity(rows);

  return (
    <>
      <WorkHeader title={t("work:digest")} description={t("work:weekly")} />
      <WorkStats tight>
        <WorkStat
          label={t("work:attention")}
          value={rows.length}
          caption={t("work:captionAttention")}
          line={segments(rowTone)}
        />
        <WorkStat
          label={t("work:overdue")}
          value={figures.overdue}
          tone={figures.overdue > 0 ? "red" : undefined}
          caption={t("work:captionOverdue")}
          line={segments((row) =>
            row.reasons.includes("overdue") ? "red" : "gray",
          )}
        />
        <WorkStat
          label={t("work:statAtRisk")}
          value={figures.risk}
          tone={figures.risk > 0 ? "amber" : undefined}
          caption={riskCaption || undefined}
          line={segments((row) => (inRisk(row) ? "amber" : "gray"))}
        />
        <WorkStat
          label={t("work:due")}
          value={figures.due}
          caption={t("work:captionDue")}
          line={segments((row) =>
            row.reasons.includes("due") ? "amber" : "gray",
          )}
        />
      </WorkStats>
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <section className="min-w-0 flex-1">
          <WorkSection title={t("work:attention")} count={rows.length} />
          {rows.length === 0 ? (
            <p className="py-2 text-sm text-muted-foreground">
              {t("work:noAttention")}
            </p>
          ) : (
            <ul
              className="divide-y divide-border"
              aria-label={t("work:attention")}
            >
              {ordered.map((row) =>
                isMobile ? (
                  <StackedDigestRow
                    key={`${row.kind}:${row.id}`}
                    row={row}
                    organizationSlug={organizationSlug}
                    now={now}
                  />
                ) : (
                  <DigestListRow
                    key={`${row.kind}:${row.id}`}
                    row={row}
                    organizationSlug={organizationSlug}
                    now={now}
                  />
                ),
              )}
            </ul>
          )}
        </section>
        <aside className="w-full shrink-0 lg:w-64">
          <WorkSection title={t("work:recent")} />
          {updates.length === 0 ? (
            <p className="py-2 text-sm text-muted-foreground">
              {t("work:noRecent")}
            </p>
          ) : (
            <>
              <ul
                className="divide-y divide-border"
                aria-label={t("work:recent")}
              >
                {shown.map((row) => (
                  <UpdateCard
                    key={`${row.kind}:${row.updateId}`}
                    row={row}
                    organizationSlug={organizationSlug}
                    now={now}
                  />
                ))}
              </ul>
              {updates.length > shown.length && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-2 w-full"
                  onClick={() => setShowAll(true)}
                >
                  {t("work:viewAllRecent")}
                </Button>
              )}
            </>
          )}
        </aside>
      </div>
    </>
  );
}

/** What a row is and where it sits: "Initiative", "Project · Faster customer onboarding", "Milestone · Installer pilot". */
function useTag(row: DigestRow) {
  const { t } = useTranslation();
  const kind =
    row.kind === "initiative"
      ? t("work:kindInitiative")
      : row.kind === "project"
        ? t("work:kindProject")
        : t("work:kindMilestone");
  const parent =
    row.kind === "project" ? row.initiative?.name : row.projectName;
  return parent ? `${kind} · ${parent}` : kind;
}

function DigestName({
  row,
  organizationSlug,
  className,
}: {
  row: DigestRow;
  organizationSlug: string;
  className?: string;
}) {
  // a milestone opens its project: it has no page of its own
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
  if (!row.slug) {
    return <span className={cn("font-medium", className)}>{row.name}</span>;
  }
  return (
    <Link {...target} className={cn("font-medium hover:underline", className)}>
      {row.name}
    </Link>
  );
}

/** Why the digest lists this, and how much a milestone still holds open. */
function Reasons({ row }: { row: DigestRow }) {
  const { t } = useTranslation();
  const open = row.openCount ?? 0;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {row.reasons.map((reason) => (
        <WorkReason key={reason} reason={reason} />
      ))}
      {open > 0 && (
        <span className="whitespace-nowrap text-muted-foreground tabular-nums">
          {t(open === 1 ? "work:openCount_one" : "work:openCount_other", {
            count: open,
          })}
        </span>
      )}
    </div>
  );
}

function DigestRowMenu({
  row,
  organizationSlug,
}: {
  row: DigestRow;
  organizationSlug: string;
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
  if (!row.slug) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t("work:moreActions")}
            className="text-muted-foreground"
          >
            <MoreHorizontalIcon />
          </Button>
        }
      />
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuItem render={<Link {...target} />}>
            {t("work:open")}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One row on a desk: what, why, when, and a way in. */
function DigestListRow({
  row,
  organizationSlug,
  now,
}: {
  row: DigestRow;
  organizationSlug: string;
  now?: Date;
}) {
  const tag = useTag(row);
  const LeadIcon = LEAD[row.kind];
  return (
    <li className="flex items-center gap-3 py-1">
      <LeadIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-2">
          <DigestName
            row={row}
            organizationSlug={organizationSlug}
            className="truncate text-sm"
          />
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {tag}
          </span>
        </div>
        <div className="mt-px">
          <Reasons row={row} />
        </div>
      </div>
      <WorkDate date={row.targetDate} now={now} className="w-38 shrink-0" />
      <DigestRowMenu row={row} organizationSlug={organizationSlug} />
    </li>
  );
}

/** The same row on a phone: one thing per line, each name a full-size target. */
function StackedDigestRow({
  row,
  organizationSlug,
  now,
}: {
  row: DigestRow;
  organizationSlug: string;
  now?: Date;
}) {
  const tag = useTag(row);
  const LeadIcon = LEAD[row.kind];
  return (
    <li className="py-2">
      <div className="flex items-center gap-2">
        <LeadIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <DigestName
          row={row}
          organizationSlug={organizationSlug}
          className="min-h-11 flex-1 break-words py-2 text-sm"
        />
        <DigestRowMenu row={row} organizationSlug={organizationSlug} />
      </div>
      <p className="ml-6 text-xs text-muted-foreground">{tag}</p>
      <div className="ml-6 flex min-h-6 items-center">
        <Reasons row={row} />
      </div>
      <div className="ml-6 flex min-h-6 items-center text-xs">
        <WorkDate date={row.targetDate} now={now} />
      </div>
    </li>
  );
}
