import { Link } from "@tanstack/react-router";
import { FlagIcon, MoreHorizontalIcon, PlusIcon } from "lucide-react";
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
import { WorkDate } from "./work-date";
import { WorkEmpty } from "./work-empty";
import { WorkHeader, WorkSection } from "./work-page";
import { Dash, WorkCount } from "./work-progress";
import { detailRoute } from "./work-routes";
import { healthTone, type Share, statusTone, wholePercent } from "./work-state";
import { WorkStat, WorkStats } from "./work-stats";
import { WorkHealth, WorkStatus } from "./work-status";

/**
 * What the list reads for one initiative. Structural on purpose: it is what
 * the view needs, not the API's whole row.
 */
export type InitiativeRow = {
  id: string;
  name: string;
  slug: string;
  objective: string | null;
  status: string;
  archivedAt: string | null;
  ownerName: string | null;
  targetDate: string | null;
  latestUpdate: { health: string | null } | null;
  rollup: {
    total: number;
    completed: number;
    tickets: Share;
    milestones: { completed: number; total: number };
  };
};

const share = (completed: number, total: number): Share => ({
  completed,
  eligible: total,
  percent: total === 0 ? null : (completed / total) * 100,
});

const isActive = (row: InitiativeRow) =>
  !row.archivedAt && row.status === "active";

/** Archived and finished rows carry no health and no countdowns. */
const isSettled = (row: InitiativeRow) =>
  !!row.archivedAt || row.status === "completed" || row.status === "canceled";

const STATES = [
  "active",
  "planned",
  "completed",
  "canceled",
  "archived",
] as const;
type State = (typeof STATES)[number];

/** Every figure the tiles above the list show, each a sum over the rows drawn. */
export function listFigures(rows: InitiativeRow[]) {
  const count = (state: string) =>
    rows.filter((row) => !row.archivedAt && row.status === state).length;
  const sum = (pick: (row: InitiativeRow) => [number, number]): Share => {
    const parts = rows.map(pick);
    return share(
      parts.reduce((total, [done]) => total + done, 0),
      parts.reduce((total, [, all]) => total + all, 0),
    );
  };
  return {
    active: count("active"),
    planned: count("planned"),
    completed: count("completed"),
    canceled: count("canceled"),
    archived: rows.filter((row) => row.archivedAt !== null).length,
    projects: sum((row) => [row.rollup.completed, row.rollup.total]),
    tickets: sum((row) => [
      row.rollup.tickets.completed,
      row.rollup.tickets.eligible,
    ]),
    atRisk: rows.filter(
      (row) =>
        isActive(row) &&
        (row.latestUpdate?.health === "at-risk" ||
          row.latestUpdate?.health === "off-track"),
    ).length,
  };
}
export type ListFigures = ReturnType<typeof listFigures>;

const STATE_CAPTIONS: Record<State, string> = {
  active: "work:captionActive",
  planned: "work:captionPlanned",
  completed: "work:captionCompleted",
  canceled: "work:captionCanceled",
  archived: "work:captionArchived",
};

/** A count with its noun, for the phone: "1 of 1 milestone". The plural form is written out. */
const LABELLED = {
  projects: ["work:ofProjects_one", "work:ofProjects_other"],
  milestones: ["work:ofMilestones_one", "work:ofMilestones_other"],
  tickets: ["work:ofTickets_one", "work:ofTickets_other"],
} as const;

/** What a count with nothing to count says, as in the approved set: "— · No milestones". */
const NONE = {
  projects: "work:noneProjects",
  milestones: "work:noneMilestones",
  tickets: "work:noneTickets",
} as const;

const percentText = (progress: Share) =>
  wholePercent(progress) === null ? "—" : `${wholePercent(progress)}%`;

export type InitiativesViewProps = {
  rows: InitiativeRow[];
  organizationSlug: string;
  archived: boolean;
  onToggleArchived: () => void;
  canCreate: boolean;
  onCreate?: () => void;
  canUpdate: boolean;
  onArchive?: (row: InitiativeRow) => void;
  /** The moment "today" is measured from; tests pass a fixed one. */
  now?: Date;
};

/** The Initiatives list: header, four tiles, then every initiative in one line. */
export function InitiativesView({
  rows,
  organizationSlug,
  archived,
  onToggleArchived,
  canCreate,
  onCreate,
  canUpdate,
  onArchive,
  now,
}: InitiativesViewProps) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const figures = listFigures(rows);
  // the caption names every state that has a count, and adds up to the number above it
  const caption = STATES.filter((state) => figures[state] > 0)
    .map((state) => t(STATE_CAPTIONS[state], { count: figures[state] }))
    .join(" · ");
  const healthWord = (row: InitiativeRow) =>
    row.latestUpdate?.health
      ? t(`work:${row.latestUpdate.health}`)
      : t("work:no-update");

  return (
    <>
      <WorkHeader
        title={t("work:initiatives")}
        description={t("work:intro")}
        actions={
          <>
            <Button
              size="sm"
              variant="outline"
              aria-pressed={archived}
              onClick={onToggleArchived}
            >
              {t("work:showArchived")}
            </Button>
            {canCreate && (
              <Button size="sm" onClick={onCreate}>
                <PlusIcon />
                {t("work:new")}
              </Button>
            )}
          </>
        }
      />
      {rows.length === 0 ? (
        <WorkEmpty icon={<FlagIcon />}>{t("work:noInitiatives")}</WorkEmpty>
      ) : (
        <>
          <WorkStats tight>
            <WorkStat
              label={t("work:initiatives")}
              value={rows.length}
              caption={caption}
              line={{
                kind: "segments",
                items: rows.map((row) => ({
                  tone: statusTone(row.status, !!row.archivedAt),
                  title: row.name,
                })),
              }}
            />
            <WorkStat
              label={t("work:statProjectsCompleted")}
              value={percentText(figures.projects)}
              caption={
                figures.projects.eligible === 0
                  ? undefined
                  : t("work:of", {
                      completed: figures.projects.completed,
                      total: figures.projects.eligible,
                    })
              }
              line={{ kind: "bar", percent: figures.projects.percent ?? 0 }}
            />
            <WorkStat
              label={t("work:statTicketsDone")}
              value={percentText(figures.tickets)}
              caption={
                figures.tickets.eligible === 0
                  ? undefined
                  : t("work:of", {
                      completed: figures.tickets.completed,
                      total: figures.tickets.eligible,
                    })
              }
              line={{ kind: "bar", percent: figures.tickets.percent ?? 0 }}
            />
            <WorkStat
              label={t("work:statAtRisk")}
              value={figures.atRisk}
              tone={figures.atRisk > 0 ? "amber" : undefined}
              caption={t("work:captionOfActive", { count: figures.active })}
              line={{
                kind: "segments",
                items: rows.filter(isActive).map((row) => ({
                  tone: healthTone(row.latestUpdate?.health),
                  title: `${row.name}: ${healthWord(row)}`,
                })),
              }}
            />
          </WorkStats>
          <WorkSection title={t("work:initiatives")} count={rows.length} />
          {isMobile ? (
            <ul className="divide-y divide-border">
              {rows.map((row) => (
                <InitiativeStackedRow
                  key={row.id}
                  row={row}
                  organizationSlug={organizationSlug}
                  canUpdate={canUpdate}
                  onArchive={onArchive}
                  now={now}
                />
              ))}
            </ul>
          ) : (
            <table
              className="w-full border-collapse tabular-nums"
              aria-label={t("work:initiatives")}
            >
              <thead>
                <tr className="h-7 text-xs text-muted-foreground">
                  {[
                    t("work:name"),
                    t("work:status"),
                    t("work:health"),
                    t("work:projects"),
                    t("projects:milestones.title"),
                    t("projects:tickets.title"),
                    t("work:owner"),
                    t("work:target"),
                  ].map((label) => (
                    <th
                      scope="col"
                      key={label}
                      className="whitespace-nowrap pr-3 text-left font-normal"
                    >
                      {label}
                    </th>
                  ))}
                  <th scope="col" className="w-7">
                    <span className="sr-only">{t("work:moreActions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((row) => (
                  <InitiativeTableRow
                    key={row.id}
                    row={row}
                    organizationSlug={organizationSlug}
                    canUpdate={canUpdate}
                    onArchive={onArchive}
                    now={now}
                  />
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </>
  );
}

function InitiativeTableRow({
  row,
  organizationSlug,
  canUpdate,
  onArchive,
  now,
}: {
  row: InitiativeRow;
  organizationSlug: string;
  canUpdate: boolean;
  onArchive?: (row: InitiativeRow) => void;
  now?: Date;
}) {
  const settled = isSettled(row);
  return (
    <tr className="group h-11 hover:bg-row-hover">
      {/* full width with no maximum: the one column that takes the space the others leave */}
      <td className="w-full max-w-0 pr-3 align-middle">
        <NameLink row={row} organizationSlug={organizationSlug} twoLine />
      </td>
      <td className="pr-3 align-middle text-muted-foreground">
        <WorkStatus
          kind="initiative"
          status={row.status}
          archived={!!row.archivedAt}
        />
      </td>
      <td className="pr-3 align-middle">
        {settled ? <Dash /> : <WorkHealth health={row.latestUpdate?.health} />}
      </td>
      <td className="pr-3 align-middle">
        <WorkCount progress={share(row.rollup.completed, row.rollup.total)} />
      </td>
      <td className="pr-3 align-middle">
        <WorkCount
          progress={share(
            row.rollup.milestones.completed,
            row.rollup.milestones.total,
          )}
        />
      </td>
      <td className="pr-3 align-middle">
        <WorkCount progress={row.rollup.tickets} />
      </td>
      <td className="min-w-0 pr-3 align-middle">
        <Owner name={row.ownerName} />
      </td>
      <td className="pr-3 align-middle">
        <WorkDate date={row.targetDate} done={settled} now={now} />
      </td>
      <td className="align-middle text-right">
        <RowMenu
          row={row}
          organizationSlug={organizationSlug}
          canUpdate={canUpdate}
          onArchive={onArchive}
          reveal
        />
      </td>
    </tr>
  );
}

function InitiativeStackedRow({
  row,
  organizationSlug,
  canUpdate,
  onArchive,
  now,
}: {
  row: InitiativeRow;
  organizationSlug: string;
  canUpdate: boolean;
  onArchive?: (row: InitiativeRow) => void;
  now?: Date;
}) {
  const settled = isSettled(row);
  return (
    <li className="py-2">
      <div className="flex items-center gap-2">
        <FlagIcon className="size-4 shrink-0 text-muted-foreground" />
        <NameLink
          row={row}
          organizationSlug={organizationSlug}
          className="min-h-11 flex-1 break-words py-2 text-sm font-medium"
        />
        <RowMenu
          row={row}
          organizationSlug={organizationSlug}
          canUpdate={canUpdate}
          onArchive={onArchive}
        />
      </div>
      <div className="ml-6 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <WorkStatus
          kind="initiative"
          status={row.status}
          archived={!!row.archivedAt}
        />
        {settled ? <Dash /> : <WorkHealth health={row.latestUpdate?.health} />}
      </div>
      {row.objective && (
        <p className="ml-6 line-clamp-2 break-words text-ui leading-snug">
          {row.objective}
        </p>
      )}
      <div className="ml-6 flex flex-wrap gap-x-3 gap-y-1 text-xs">
        <LabeledCount
          kind="projects"
          progress={share(row.rollup.completed, row.rollup.total)}
        />
        <LabeledCount
          kind="milestones"
          progress={share(
            row.rollup.milestones.completed,
            row.rollup.milestones.total,
          )}
        />
        <LabeledCount kind="tickets" progress={row.rollup.tickets} />
      </div>
      <div className="ml-6 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <Owner name={row.ownerName} />
        <WorkDate date={row.targetDate} done={settled} now={now} />
      </div>
    </li>
  );
}

function NameLink({
  row,
  organizationSlug,
  twoLine = false,
  className,
}: {
  row: InitiativeRow;
  organizationSlug: string;
  twoLine?: boolean;
  className?: string;
}) {
  return (
    <Link
      to={detailRoute}
      params={{ organizationSlug, initiativeSlug: row.slug }}
      className={cn(
        twoLine
          ? "flex min-w-0 flex-col justify-center gap-px"
          : "min-w-0 truncate",
        "font-medium hover:underline",
        className,
      )}
    >
      <span className="truncate">{row.name}</span>
      {twoLine && row.objective && (
        <span className="truncate text-xs font-normal text-muted-foreground">
          {row.objective}
        </span>
      )}
    </Link>
  );
}

function Owner({ name }: { name: string | null }) {
  const { t } = useTranslation();
  const initials = (name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
  if (!name) {
    return <span className="text-muted-foreground">{t("work:none")}</span>;
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold leading-none text-secondary-foreground">
        {initials}
      </span>
      <span className="truncate">{name}</span>
    </span>
  );
}

function LabeledCount({
  kind,
  progress,
}: {
  kind: keyof typeof LABELLED;
  progress: Share;
}) {
  const { t } = useTranslation();
  const percent = wholePercent(progress);
  // nothing to count: a dash, and what is empty, never "0 of 0"
  if (percent === null) {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap">
        <Dash />
        <span className="text-muted-foreground">{t(NONE[kind])}</span>
      </span>
    );
  }
  const [one, other] = LABELLED[kind];
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums">
      <span>
        {t(progress.eligible === 1 ? one : other, {
          completed: progress.completed,
          total: progress.eligible,
        })}
      </span>
      <span className="text-muted-foreground">· {percent}%</span>
    </span>
  );
}

function RowMenu({
  row,
  organizationSlug,
  canUpdate,
  onArchive,
  reveal = false,
}: {
  row: InitiativeRow;
  organizationSlug: string;
  canUpdate: boolean;
  onArchive?: (row: InitiativeRow) => void;
  /** Hidden until the row is hovered or focused, as on desktop. */
  reveal?: boolean;
}) {
  const { t } = useTranslation();
  if (!canUpdate) return null;
  const archived = !!row.archivedAt;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t("work:moreActions")}
            className={cn(
              "text-muted-foreground",
              reveal &&
                "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100",
            )}
          >
            <MoreHorizontalIcon />
          </Button>
        }
      />
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuItem
            render={
              <Link
                to={detailRoute}
                params={{ organizationSlug, initiativeSlug: row.slug }}
              />
            }
          >
            {t("work:open")}
          </DropdownMenuItem>
          {onArchive && (
            <DropdownMenuItem onClick={() => onArchive(row)}>
              {archived ? t("work:restore") : t("work:archive")}
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
