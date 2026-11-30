import { Link } from "@tanstack/react-router";
import {
  CalendarDaysIcon,
  ChevronRightIcon,
  CircleDotIcon,
  FolderKanbanIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  SignalIcon,
  UsersIcon,
} from "lucide-react";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { Tabs, TabsList, TabsPanel, TabsTrigger } from "@/components/ui/tabs";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/cn";
import { formatDateShort } from "@/lib/format";
import { ResourceItem, type ResourceRow } from "./resource-list";
import type { UpdateRow } from "./update-card";
import { WorkDate } from "./work-date";
import { Owner, OwnerAvatar } from "./work-owner";
import { WorkHeader, WorkProperty, WorkSection } from "./work-page";
import { Dash, WorkProgress } from "./work-progress";
import { detailRoute, projectRoute } from "./work-routes";
import {
  calendarDate,
  healthTone,
  isLate,
  milestoneState,
  type Share,
  statusTone,
  wholePercent,
} from "./work-state";
import { WorkStat, WorkStats } from "./work-stats";
import { WorkHealth, WorkStatus } from "./work-status";
import { timelineMonths, timelinePercent, timelineSpan } from "./work-timeline";

/**
 * What the page reads for one milestone of a project. Structural on purpose:
 * it is what the view needs, not the API's whole row.
 */
export type MilestoneRow = {
  id: string;
  name: string;
  targetDate: string | null;
  completedAt: string | null;
  rank: number;
  progress: Share;
};

export type InitiativeProject = {
  id: string;
  slug: string;
  name: string;
  summary: string | null;
  status: string;
  archivedAt: string | null;
  priority: string | null;
  startDate: string | null;
  targetDate: string | null;
  health: string | null;
  progress: Share;
  milestones: MilestoneRow[];
  /** What the viewer may do with this project; absent in tests that need none of it. */
  viewerPrivilege?: string;
};

export type InitiativeDetail = {
  id: string;
  slug: string;
  name: string;
  status: string;
  archivedAt: string | null;
  objective: string | null;
  successCriteria: string | null;
  ownerName: string | null;
  leadTeamName: string | null;
  priority: string | null;
  targetDate: string | null;
  latestUpdate: { health: string | null } | null;
  rollup: {
    total: number;
    completed: number;
    active: number;
    atRisk: number;
    tickets: Share;
    milestones: { completed: number; total: number };
  };
  projects: InitiativeProject[];
};

export type { ResourceRow };

const share = (completed: number, total: number): Share => ({
  completed,
  eligible: total,
  percent: total === 0 ? null : (completed / total) * 100,
});

/** Finished, archived or canceled: history, with no health and no countdowns. */
const isFinished = (row: { archivedAt: string | null; status: string }) =>
  !!row.archivedAt || row.status === "completed" || row.status === "canceled";

/** Every figure the tiles show, each read off the initiative's own rollup. */
export function initiativeFigures(row: InitiativeDetail) {
  return {
    projects: share(row.rollup.completed, row.rollup.total),
    milestones: share(
      row.rollup.milestones.completed,
      row.rollup.milestones.total,
    ),
    tickets: row.rollup.tickets,
    atRisk: row.rollup.atRisk,
    active: row.rollup.active,
  };
}

export type InitiativeViewProps = {
  row: InitiativeDetail;
  updates: UpdateRow[];
  resources: ResourceRow[];
  organizationSlug: string;
  /** The moment "today" is measured from; tests pass a fixed one. */
  now?: Date;
  /** What the viewer may do here. A way of writing shows only when it may. */
  can: {
    edit: boolean;
    manage: boolean;
    removeProject: (project: InitiativeProject) => boolean;
  };
  on: {
    edit: () => void;
    archive: () => void;
    includeProject: () => void;
    removeProject: (project: InitiativeProject) => void;
    addResource: () => void;
    publishUpdate: () => void;
  };
};

type Tab = "overview" | "timeline" | "updates";

const percentText = (progress: Share) =>
  wholePercent(progress) === null ? "—" : `${wholePercent(progress)}%`;

/** The open milestones of every project but the one whose row is open, soonest first. */
export function otherOpenMilestones(
  projects: InitiativeProject[],
  openId: string | null,
) {
  return projects
    .filter((project) => project.id !== openId)
    .flatMap((project) =>
      project.milestones
        .filter((milestone) => !milestone.completedAt)
        .map((milestone) => ({ milestone, project })),
    )
    .sort(
      (a, b) =>
        (a.milestone.targetDate ?? "9999-12-31").localeCompare(
          b.milestone.targetDate ?? "9999-12-31",
        ) || a.milestone.rank - b.milestone.rank,
    );
}

/** An initiative's page: header, four tiles, then one of three tabs. */
export function InitiativeView({
  row,
  updates,
  resources,
  organizationSlug,
  now,
  can,
  on,
}: InitiativeViewProps) {
  const { t, i18n } = useTranslation();
  const [tab, setTab] = useState<Tab>("overview");
  const figures = initiativeFigures(row);
  const live = !row.archivedAt;
  const at = now ?? new Date();
  // "1 of 5" under a ratio; nothing under an empty scope
  const captionOf = (progress: Share) =>
    progress.eligible === 0
      ? undefined
      : t("work:of", {
          completed: progress.completed,
          total: progress.eligible,
        });

  return (
    <>
      <InitiativeHeader row={row} live={live} now={at} can={can} on={on} />
      {!live && (
        <p className="text-ui text-muted-foreground">
          {t("work:archivedHint")}
        </p>
      )}
      <WorkStats tight>
        <WorkStat
          label={t("work:statProjectsCompleted")}
          value={percentText(figures.projects)}
          caption={captionOf(figures.projects)}
          line={{ kind: "bar", percent: figures.projects.percent ?? 0 }}
        />
        <WorkStat
          label={t("work:statMilestonesComplete")}
          value={percentText(figures.milestones)}
          caption={captionOf(figures.milestones)}
          line={{ kind: "bar", percent: figures.milestones.percent ?? 0 }}
        />
        <WorkStat
          label={t("work:statTicketsDone")}
          value={percentText(figures.tickets)}
          caption={captionOf(figures.tickets)}
          line={{ kind: "bar", percent: figures.tickets.percent ?? 0 }}
        />
        {live ? (
          <WorkStat
            label={t("work:statProjectsAtRisk")}
            value={figures.atRisk}
            tone={figures.atRisk > 0 ? "amber" : undefined}
            caption={
              figures.active > 0
                ? t("work:ofActiveRisk", {
                    count: figures.active,
                    percent: Math.round(
                      (figures.atRisk / figures.active) * 100,
                    ),
                  })
                : undefined
            }
            line={{
              kind: "segments",
              items: row.projects
                .filter((project) => !isFinished(project))
                .map((project) => ({
                  tone: healthTone(project.health),
                  title: project.name,
                })),
            }}
          />
        ) : (
          // an archive rings no alarm: it counts what it holds
          <WorkStat
            label={t("work:projects")}
            value={row.rollup.total}
            caption={t("work:activeFinished", {
              active: figures.active,
              finished: row.rollup.total - figures.active,
            })}
            line={{
              kind: "segments",
              items: row.projects.map((project) => ({
                tone: statusTone(project.status, !!project.archivedAt),
                title: project.name,
              })),
            }}
          />
        )}
      </WorkStats>
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as Tab)}
        className="mt-6 gap-0"
      >
        <TabsList variant="underline">
          <TabsTrigger value="overview">{t("work:tabOverview")}</TabsTrigger>
          <TabsTrigger value="timeline">{t("work:tabTimeline")}</TabsTrigger>
          <TabsTrigger value="updates">
            {t("work:tabUpdates")}
            <span className="ml-1 text-xs text-muted-foreground tabular-nums">
              {updates.length}
            </span>
          </TabsTrigger>
        </TabsList>
        <TabsPanel value="overview" className="pt-4 focus-visible:outline-none">
          <InitiativeOverview
            row={row}
            updates={updates}
            resources={resources}
            organizationSlug={organizationSlug}
            live={live}
            now={at}
            can={can}
            on={on}
          />
        </TabsPanel>
        <TabsPanel value="timeline" className="pt-4 focus-visible:outline-none">
          <InitiativeTimeline
            row={row}
            organizationSlug={organizationSlug}
            live={live}
            now={at}
            monthLabel={(date) =>
              new Intl.DateTimeFormat(i18n.language, {
                month: "long",
                timeZone: "UTC",
              }).format(Date.UTC(date.getFullYear(), date.getMonth(), 1))
            }
          />
        </TabsPanel>
        <TabsPanel value="updates" className="pt-4 focus-visible:outline-none">
          <InitiativeUpdates
            updates={updates}
            organizationSlug={organizationSlug}
            live={live}
            can={can}
            on={on}
          />
        </TabsPanel>
      </Tabs>
    </>
  );
}

function InitiativeHeader({
  row,
  live,
  now,
  can,
  on,
}: Pick<InitiativeViewProps, "can" | "on"> & {
  row: InitiativeDetail;
  live: boolean;
  now: Date;
}) {
  const { t } = useTranslation();
  return (
    <WorkHeader
      title={row.name}
      properties={
        <>
          <WorkStatus kind="initiative" status={row.status} archived={!live} />
          {live ? <WorkHealth health={row.latestUpdate?.health} /> : <Dash />}
          <Owner name={row.ownerName} />
          {row.leadTeamName && (
            <WorkProperty icon={<UsersIcon aria-hidden="true" />}>
              {row.leadTeamName}
            </WorkProperty>
          )}
          <WorkProperty icon={<CalendarDaysIcon aria-hidden="true" />}>
            <WorkDate date={row.targetDate} done={!live} now={now} />
          </WorkProperty>
          {row.priority && (
            <WorkProperty icon={<SignalIcon aria-hidden="true" />}>
              {t(`work:${row.priority}`)}
            </WorkProperty>
          )}
        </>
      }
      actions={
        <>
          {live && can.edit && (
            <Button size="sm" variant="outline" onClick={on.edit}>
              <PencilIcon />
              {t("work:edit")}
            </Button>
          )}
          {!live && can.manage && (
            <Button size="sm" onClick={on.archive}>
              {t("work:restore")}
            </Button>
          )}
        </>
      }
    />
  );
}

/** What a project's milestones say on its second line. */
function MilestoneLine({
  project,
  live,
  now,
}: {
  project: InitiativeProject;
  live: boolean;
  now: Date;
}) {
  const { t } = useTranslation();
  const total = project.milestones.length;
  const open = project.milestones.filter((milestone) => !milestone.completedAt);
  const parts: { key: string; text: string; alarm?: boolean }[] = [];
  if (total === 0) {
    // no milestones: every ticket that counts is waiting for one
    parts.push({ key: "none", text: t("work:noMilestones") });
    if (project.progress.eligible > 0) {
      parts.push({
        key: "unassigned",
        text: t(
          project.progress.eligible === 1
            ? "work:unassigned_one"
            : "work:unassigned_other",
          { count: project.progress.eligible },
        ),
      });
    }
  } else {
    parts.push({
      key: "count",
      text: t(
        total === 1 ? "work:ofMilestones_one" : "work:ofMilestones_other",
        {
          completed: total - open.length,
          total,
        },
      ),
    });
    const overdue = open.filter((milestone) =>
      isLate(milestone.targetDate, false, now),
    ).length;
    if (live && overdue > 0) {
      parts.push({
        key: "overdue",
        alarm: true,
        text: t(overdue === 1 ? "work:msOverdue_one" : "work:msOverdue_other", {
          count: overdue,
        }),
      });
    }
  }
  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={part.key}>
          {index > 0 && " · "}
          <span className={cn(part.alarm && "font-medium text-tone-red")}>
            {part.text}
          </span>
        </Fragment>
      ))}
    </>
  );
}

/** A column header of a table here: its name, or nothing where a column has none. */
function Head({ columns }: { columns: { key: string; label: string }[] }) {
  return (
    <tr className="h-7 text-xs text-muted-foreground">
      <th scope="col" className="w-9" />
      {columns.map((column) => (
        <th
          scope="col"
          key={column.key}
          className="whitespace-nowrap pr-3 text-left font-normal"
        >
          {column.label}
        </th>
      ))}
      <th scope="col" className="w-7" />
    </tr>
  );
}

/** The first tab: the projects, with their milestones, and what the initiative is for. */
function InitiativeOverview({
  row,
  updates,
  resources,
  organizationSlug,
  live,
  now,
  can,
  on,
}: Pick<InitiativeViewProps, "can" | "on"> & {
  row: InitiativeDetail;
  updates: UpdateRow[];
  resources: ResourceRow[];
  organizationSlug: string;
  live: boolean;
  now: Date;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const [openId, setOpenId] = useState<string | null>(null);
  const others = otherOpenMilestones(row.projects, openId);
  return (
    <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
      <section className="min-w-0 flex-1">
        <WorkSection title={t("work:projects")} count={row.projects.length}>
          {live && can.edit && (
            <Button size="sm" onClick={on.includeProject}>
              <PlusIcon />
              {t("work:addProject")}
            </Button>
          )}
        </WorkSection>
        {row.projects.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">
            {t("work:noProjects")}
          </p>
        ) : isMobile ? (
          <ul
            className="divide-y divide-border"
            aria-label={t("work:projects")}
          >
            {row.projects.map((project) => (
              <Fragment key={project.id}>
                <StackedProject
                  project={project}
                  organizationSlug={organizationSlug}
                  live={live}
                  now={now}
                  open={openId === project.id}
                  onToggle={
                    project.milestones.length > 0
                      ? () =>
                          setOpenId(openId === project.id ? null : project.id)
                      : undefined
                  }
                  can={can}
                  on={on}
                />
                {openId === project.id &&
                  project.milestones.map((milestone) => (
                    <StackedMilestone
                      key={milestone.id}
                      milestone={milestone}
                      project={project}
                      organizationSlug={organizationSlug}
                      live={live}
                      now={now}
                    />
                  ))}
              </Fragment>
            ))}
          </ul>
        ) : (
          <table
            className="w-full border-collapse tabular-nums"
            aria-label={t("work:projects")}
          >
            <thead>
              <Head
                columns={[
                  { key: "name", label: t("work:name") },
                  { key: "status", label: t("work:status") },
                  { key: "health", label: t("work:health") },
                  { key: "target", label: t("work:target") },
                  { key: "tickets", label: t("projects:tickets.title") },
                ]}
              />
            </thead>
            <tbody className="divide-y divide-border">
              {row.projects.map((project) => (
                <Fragment key={project.id}>
                  <ProjectRow
                    project={project}
                    organizationSlug={organizationSlug}
                    live={live}
                    now={now}
                    open={openId === project.id}
                    onToggle={setOpenId}
                    can={can}
                    on={on}
                  />
                  {openId === project.id &&
                    project.milestones.map((milestone) => (
                      <NestedMilestoneRow
                        key={milestone.id}
                        milestone={milestone}
                        project={project}
                        organizationSlug={organizationSlug}
                        live={live}
                        now={now}
                      />
                    ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
        {others.length > 0 && (
          <>
            <WorkSection
              title={t("work:otherOpenMilestones")}
              count={others.length}
              className="mt-6"
            />
            {isMobile ? (
              <ul
                className="divide-y divide-border"
                aria-label={t("work:otherOpenMilestones")}
              >
                {others.map(({ milestone, project }) => (
                  <StackedMilestone
                    key={milestone.id}
                    milestone={milestone}
                    project={project}
                    organizationSlug={organizationSlug}
                    live={live}
                    now={now}
                    namesProject
                  />
                ))}
              </ul>
            ) : (
              <table
                className="w-full border-collapse tabular-nums"
                aria-label={t("work:otherOpenMilestones")}
              >
                <thead>
                  <Head
                    columns={[
                      { key: "name", label: t("work:name") },
                      { key: "status", label: t("work:status") },
                      { key: "health", label: "" },
                      { key: "target", label: t("work:target") },
                      { key: "tickets", label: t("projects:tickets.title") },
                    ]}
                  />
                </thead>
                <tbody className="divide-y divide-border">
                  {others.map(({ milestone, project }) => (
                    <NestedMilestoneRow
                      key={milestone.id}
                      milestone={milestone}
                      project={project}
                      organizationSlug={organizationSlug}
                      live={live}
                      now={now}
                      namesProject
                    />
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </section>
      <aside
        className="w-full shrink-0 lg:w-64"
        aria-label={t("work:aboutInitiative")}
      >
        <WorkSection title={t("work:objective")} />
        {row.objective ? (
          <p className="text-sm leading-snug">{row.objective}</p>
        ) : (
          <p className="text-sm text-muted-foreground">{t("work:none")}</p>
        )}
        {row.successCriteria && (
          <>
            <h3 className="mt-4 text-ui font-semibold">{t("work:success")}</h3>
            <p className="text-sm leading-snug text-muted-foreground">
              {row.successCriteria}
            </p>
          </>
        )}
        <WorkSection title={t("work:recent")} className="mt-6" />
        {updates.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">
            {t("work:noUpdates")}
          </p>
        ) : (
          <ul className="divide-y divide-border" aria-label={t("work:recent")}>
            {updates.slice(0, 3).map((update) => (
              <RailUpdate
                key={`${update.kind}:${update.updateId}`}
                update={update}
              />
            ))}
          </ul>
        )}
        <WorkSection title={t("work:resources")} className="mt-6">
          {live && can.edit && (
            <Button size="sm" variant="ghost" onClick={on.addResource}>
              <PlusIcon />
              {t("work:addResource")}
            </Button>
          )}
        </WorkSection>
        {resources.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">
            {t("work:noResources")}
          </p>
        ) : (
          <ul
            className="divide-y divide-border"
            aria-label={t("work:resources")}
          >
            {resources.map((resource) => (
              <ResourceItem
                key={resource.id}
                row={resource}
                organizationSlug={organizationSlug}
              />
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}

const projectLink = (
  project: { slug: string },
  organizationSlug: string,
  className?: string,
) => ({
  to: projectRoute,
  params: { organizationSlug, projectSlug: project.slug },
  className,
});

function ProjectRow({
  project,
  organizationSlug,
  live,
  now,
  open,
  onToggle,
  can,
  on,
}: {
  project: InitiativeProject;
  organizationSlug: string;
  live: boolean;
  now: Date;
  open: boolean;
  onToggle: (id: string | null) => void;
} & Pick<InitiativeViewProps, "can" | "on">) {
  const { t } = useTranslation();
  const finished = !live || isFinished(project);
  const hasMilestones = project.milestones.length > 0;
  return (
    <tr className="group h-11 hover:bg-row-hover">
      <td className="pr-1 align-middle">
        {hasMilestones ? (
          <Button
            size="icon-sm"
            variant="ghost"
            className={cn("text-muted-foreground", !open && "-rotate-90")}
            aria-expanded={open}
            aria-label={t(
              open ? "work:hideMilestones" : "work:showMilestones",
              {
                name: project.name,
              },
            )}
            onClick={() => onToggle(open ? null : project.id)}
          >
            <ChevronRightIcon />
          </Button>
        ) : (
          <span className="block size-7" />
        )}
      </td>
      {/* full width with no maximum: the one column that takes the space left */}
      <td className="w-full max-w-0 pr-3 align-middle">
        <Link
          {...projectLink(
            project,
            organizationSlug,
            "flex min-w-0 flex-col justify-center gap-px font-medium hover:underline",
          )}
        >
          <span className="truncate">{project.name}</span>
          <span className="truncate text-xs font-normal text-muted-foreground">
            <MilestoneLine project={project} live={!finished} now={now} />
          </span>
        </Link>
      </td>
      <td className="whitespace-nowrap pr-3 align-middle">
        <WorkStatus
          kind="project"
          status={project.status}
          archived={!!project.archivedAt}
        />
      </td>
      <td className="whitespace-nowrap pr-3 align-middle">
        {finished ? <Dash /> : <WorkHealth health={project.health} />}
      </td>
      <td className="whitespace-nowrap pr-3 align-middle">
        <WorkDate date={project.targetDate} done={finished} now={now} />
      </td>
      <td className="whitespace-nowrap pr-3 align-middle">
        <WorkProgress progress={project.progress} done={finished} />
      </td>
      <td className="align-middle text-right">
        <RowMenu
          reveal
          label={project.name}
          link={projectLink(project, organizationSlug)}
          onRemove={
            live && can.edit && can.removeProject(project)
              ? () => on.removeProject(project)
              : undefined
          }
        />
      </td>
    </tr>
  );
}

/** A milestone under its project, or under "Other open milestones" with its project named. */
function NestedMilestoneRow({
  milestone,
  project,
  organizationSlug,
  live,
  now,
  namesProject = false,
}: {
  milestone: MilestoneRow;
  project: InitiativeProject;
  organizationSlug: string;
  live: boolean;
  now: Date;
  namesProject?: boolean;
}) {
  const { t } = useTranslation();
  const done = !!milestone.completedAt;
  return (
    <tr className="group h-8 hover:bg-row-hover">
      <td className="pr-1 align-middle">
        {/* the guide line that says this belongs to the row above */}
        <span className="ml-3 block h-5 w-px bg-border" />
      </td>
      <td className="w-full max-w-0 pr-3 align-middle">
        <span className="flex min-w-0 items-center gap-2 font-medium">
          <Link
            {...projectLink(
              project,
              organizationSlug,
              "flex min-w-0 items-center gap-2 hover:underline",
            )}
          >
            <CircleDotIcon
              aria-hidden="true"
              className={cn(
                "size-4 shrink-0",
                done ? "text-tone-green" : "text-muted-foreground",
              )}
            />
            <span className="truncate">{milestone.name}</span>
          </Link>
          {namesProject && (
            <span className="min-w-0 truncate text-xs font-normal text-muted-foreground">
              {t("work:in")}{" "}
              <Link
                {...projectLink(project, organizationSlug, "hover:underline")}
              >
                {project.name}
              </Link>
            </span>
          )}
        </span>
      </td>
      <td className="whitespace-nowrap pr-3 align-middle">
        <WorkStatus kind="milestone" status={milestoneState(milestone)} />
      </td>
      <td className="pr-3 align-middle" />
      <td className="whitespace-nowrap pr-3 align-middle">
        <WorkDate date={milestone.targetDate} done={done || !live} now={now} />
      </td>
      <td className="whitespace-nowrap pr-3 align-middle">
        <WorkProgress progress={milestone.progress} done={done} />
      </td>
      <td />
    </tr>
  );
}

function RowMenu({
  link,
  label,
  onRemove,
  reveal = false,
}: {
  link: { to: string; params: Record<string, string>; className?: string };
  label: string;
  onRemove?: () => void;
  /** Hidden until the row is hovered or focused, as on a desk. */
  reveal?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t("work:rowActions", { name: label })}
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
          <DropdownMenuItem render={<Link {...link} />}>
            {t("work:open")}
          </DropdownMenuItem>
          {onRemove && (
            <DropdownMenuItem onClick={onRemove}>
              {t("work:remove")}
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function StackedProject({
  project,
  organizationSlug,
  live,
  now,
  open,
  onToggle,
  can,
  on,
}: {
  project: InitiativeProject;
  organizationSlug: string;
  live: boolean;
  now: Date;
  open: boolean;
  onToggle?: () => void;
} & Pick<InitiativeViewProps, "can" | "on">) {
  const { t } = useTranslation();
  const finished = !live || isFinished(project);
  return (
    <li className="py-2">
      <div className="flex items-center gap-1">
        {onToggle ? (
          <Button
            size="icon-sm"
            variant="ghost"
            className={cn(
              "shrink-0 text-muted-foreground",
              !open && "-rotate-90",
            )}
            aria-expanded={open}
            aria-label={t(
              open ? "work:hideMilestones" : "work:showMilestones",
              {
                name: project.name,
              },
            )}
            onClick={onToggle}
          >
            <ChevronRightIcon />
          </Button>
        ) : (
          <span className="block size-7 shrink-0" />
        )}
        <FolderKanbanIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <Link
          {...projectLink(
            project,
            organizationSlug,
            "min-h-11 min-w-0 flex-1 break-words py-2 text-sm font-medium hover:underline",
          )}
        >
          {project.name}
        </Link>
        <RowMenu
          link={projectLink(project, organizationSlug)}
          label={project.name}
          onRemove={
            live && can.edit && can.removeProject(project)
              ? () => on.removeProject(project)
              : undefined
          }
        />
      </div>
      <div className="ml-6 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <WorkStatus
          kind="project"
          status={project.status}
          archived={!!project.archivedAt}
        />
        {finished ? <Dash /> : <WorkHealth health={project.health} />}
        <WorkDate date={project.targetDate} done={finished} now={now} />
      </div>
      <p className="ml-6 text-xs text-muted-foreground">
        <MilestoneLine project={project} live={!finished} now={now} />
      </p>
      <div className="ml-6 flex min-h-6 items-center text-xs">
        <WorkProgress progress={project.progress} done={finished} />
      </div>
    </li>
  );
}

function StackedMilestone({
  milestone,
  project,
  organizationSlug,
  live,
  now,
  namesProject = false,
}: {
  milestone: MilestoneRow;
  project: InitiativeProject;
  organizationSlug: string;
  live: boolean;
  now: Date;
  namesProject?: boolean;
}) {
  const { t } = useTranslation();
  const done = !!milestone.completedAt;
  return (
    <li className="py-2 pl-6">
      <Link
        {...projectLink(
          project,
          organizationSlug,
          "flex min-h-11 min-w-0 items-center gap-2 py-2 text-sm font-medium hover:underline",
        )}
      >
        <CircleDotIcon
          aria-hidden="true"
          className={cn(
            "size-4 shrink-0",
            done ? "text-tone-green" : "text-muted-foreground",
          )}
        />
        <span className="min-w-0 flex-1 break-words">{milestone.name}</span>
      </Link>
      {namesProject && (
        // the milestone's own name opens the project: the words only say which one
        <p className="ml-6 text-xs text-muted-foreground">
          {t("work:in")} {project.name}
        </p>
      )}
      <div className="ml-6 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <WorkStatus kind="milestone" status={milestoneState(milestone)} />
        <WorkDate date={milestone.targetDate} done={done || !live} now={now} />
      </div>
      <div className="ml-6 flex min-h-6 items-center text-xs">
        <WorkProgress progress={milestone.progress} done={done} />
      </div>
    </li>
  );
}

/** One update in the rail: who wrote it, when, how the thing stood, and what they wrote. */
function RailUpdate({ update }: { update: UpdateRow }) {
  const { t, i18n } = useTranslation();
  return (
    <li className="flex gap-2 py-2">
      <OwnerAvatar name={update.authorName} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <span className="truncate">
            {update.authorName ?? t("work:unknown")}
          </span>
          <span>·</span>
          <time dateTime={update.createdAt} className="truncate">
            {new Date(update.createdAt).toLocaleDateString(i18n.language, {
              month: "short",
              day: "numeric",
            })}
          </time>
          <span className="flex-1" />
          <WorkHealth health={update.health} iconOnly />
        </div>
        <p className="mt-1 line-clamp-2 break-words text-ui leading-snug">
          {update.content}
        </p>
      </div>
    </li>
  );
}

/** The second tab: every project against the months, its milestones marked, today lined. */
function InitiativeTimeline({
  row,
  organizationSlug,
  live,
  now,
  monthLabel,
}: {
  row: InitiativeDetail;
  organizationSlug: string;
  live: boolean;
  now: Date;
  monthLabel: (date: Date) => string;
}) {
  const { t } = useTranslation();
  const milestones = row.projects.flatMap((project) =>
    project.milestones.map((milestone) => ({ milestone, project })),
  );
  const span = timelineSpan(
    row.projects,
    milestones.map(({ milestone }) => milestone),
    now,
  );
  const months = timelineMonths(span);
  const today = timelinePercent(now, span);
  // the label column is fixed; everything after it is the span
  const LANE = "14.5rem";
  const at = (percent: number) =>
    `calc(${LANE} + (100% - ${LANE}) * ${Math.max(0, Math.min(100, percent)) / 100})`;
  type Lane = {
    left: number;
    width: number;
    /** drawn dashed: there is a target but no start to measure from */
    noStart: boolean;
    /** running past today: there is a start but no target yet */
    openEnded: boolean;
  };
  const laneOf = (project: InitiativeProject): Lane | null => {
    const start = calendarDate(project.startDate);
    const end = calendarDate(project.targetDate);
    if (start && end)
      return {
        left: timelinePercent(start, span),
        width: timelinePercent(end, span) - timelinePercent(start, span),
        noStart: false,
        openEnded: false,
      };
    if (end)
      return {
        left: 0,
        width: timelinePercent(end, span),
        noStart: true,
        openEnded: false,
      };
    if (start)
      return {
        left: timelinePercent(start, span),
        width: Math.max(
          1,
          timelinePercent(now, span) - timelinePercent(start, span),
        ),
        noStart: false,
        openEnded: true,
      };
    return null;
  };
  const short = (date: Date) => formatDateShort(date).replace(/,.*$/, "");
  const legend = [
    { swatch: "bg-foreground/70", word: t("work:legendSpan") },
    {
      swatch: "border border-dashed border-foreground/60",
      word: t("work:legendNoStart"),
    },
    { swatch: "rotate-45 bg-foreground/70", word: t("work:legendMilestone") },
    { swatch: "rotate-45 bg-tone-green", word: t("work:completed") },
    { swatch: "rotate-45 bg-tone-red", word: t("work:overdue") },
    { swatch: "bg-tone-red", word: t("work:today") },
  ];
  return (
    <div data-testid="work-timeline">
      <WorkSection title={t("work:tabTimeline")}>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-normal text-muted-foreground">
          {legend.map((item) => (
            <span key={item.word} className="flex items-center gap-1.5">
              <span className={cn("block h-2 w-4", item.swatch)} />
              {item.word}
            </span>
          ))}
        </div>
      </WorkSection>
      <div className="overflow-x-auto">
        <div className="relative min-w-96">
          {/* today, drawn across the whole chart */}
          {today >= 0 && today <= 100 && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 z-10 w-px bg-tone-red"
              style={{ left: at(today) }}
            />
          )}
          <div className="flex h-8 items-center border-b border-border text-xs text-muted-foreground">
            <div className="shrink-0 pr-3" style={{ width: LANE }}>
              {t("work:projects")}
            </div>
            <div className="flex min-w-0 flex-1">
              {months.map((month) => (
                <span
                  key={month.key}
                  className="truncate border-l border-border pl-2 first:border-l-0 first:pl-0"
                  style={{ width: `${month.percent}%` }}
                >
                  {/* a sliver of a month is a tick, not a name cut short */}
                  {month.percent >= 9 && monthLabel(month.start)}
                </span>
              ))}
            </div>
          </div>
          <ul className="divide-y divide-border">
            {row.projects.map((project) => {
              const lane = laneOf(project);
              const finished = !live || isFinished(project);
              const done = project.progress.completed;
              const total = project.progress.eligible;
              const start = calendarDate(project.startDate);
              const end = calendarDate(project.targetDate);
              const dates = !lane
                ? t("work:noDates")
                : lane.noStart
                  ? t("work:dueOn", { date: short(end as Date) })
                  : lane.openEnded
                    ? t("work:fromOn", { date: short(start as Date) })
                    : t("work:span", {
                        start: short(start as Date),
                        end: short(end as Date),
                      });
              // what it holds is said only when there is something to count: never "0 of 0"
              const said =
                total > 0
                  ? `${dates} · ${t("work:of", { completed: done, total })}`
                  : dates;
              return (
                <li key={project.id} className="flex items-center gap-3 py-2">
                  <Link
                    {...projectLink(
                      project,
                      organizationSlug,
                      "flex w-full min-w-0 flex-col gap-px font-medium hover:underline",
                    )}
                    style={{ width: LANE, flex: "none" }}
                  >
                    <span className="truncate">{project.name}</span>
                    <span className="truncate text-xs font-normal text-muted-foreground">
                      {said}
                    </span>
                  </Link>
                  <div className="relative h-6 min-w-0 flex-1">
                    {lane && (
                      <span
                        title={`${project.name}: ${lane.noStart ? t("work:legendNoStart") : t("work:legendSpan")}`}
                        className={cn(
                          "absolute top-2 h-2 rounded-full",
                          lane.noStart
                            ? "border border-dashed border-foreground/60"
                            : finished
                              ? "bg-foreground/35"
                              : "bg-foreground/70",
                        )}
                        style={{
                          left: `${lane.left}%`,
                          width: `${Math.max(1, lane.width)}%`,
                        }}
                      />
                    )}
                    {project.milestones.map((milestone) => {
                      const date = calendarDate(milestone.targetDate);
                      if (!date) return null;
                      const complete = !!milestone.completedAt;
                      const late =
                        !complete &&
                        live &&
                        isLate(milestone.targetDate, false, now);
                      return (
                        <span
                          key={milestone.id}
                          title={`${milestone.name} · ${formatDateShort(date)}`}
                          className={cn(
                            "absolute top-1 size-2 rotate-45 rounded-sm",
                            complete
                              ? "bg-tone-green"
                              : late
                                ? "bg-tone-red"
                                : "bg-foreground/70",
                          )}
                          style={{
                            left: `calc(${timelinePercent(date, span)}% - 0.25rem)`,
                          }}
                        />
                      );
                    })}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      <WorkSection
        title={t("projects:milestones.title")}
        count={milestones.length}
        className="mt-6"
      />
      <table
        className="w-full border-collapse tabular-nums"
        aria-label={t("projects:milestones.title")}
      >
        <thead>
          <Head
            columns={[
              { key: "name", label: t("work:name") },
              { key: "status", label: t("work:status") },
              { key: "target", label: t("work:target") },
              { key: "tickets", label: t("projects:tickets.title") },
            ]}
          />
        </thead>
        <tbody className="divide-y divide-border">
          {milestones.map(({ milestone, project }) => (
            <NestedMilestoneRow
              key={milestone.id}
              milestone={milestone}
              project={project}
              organizationSlug={organizationSlug}
              live={live}
              now={now}
              namesProject
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The third tab: every update in one stream, and the way to add one. */
function InitiativeUpdates({
  updates,
  organizationSlug,
  live,
  can,
  on,
}: Pick<InitiativeViewProps, "can" | "on"> & {
  updates: UpdateRow[];
  organizationSlug: string;
  live: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      <WorkSection title={t("work:recent")} count={updates.length}>
        {live && can.edit && (
          <Button size="sm" onClick={on.publishUpdate}>
            <PlusIcon />
            {t("work:publish")}
          </Button>
        )}
      </WorkSection>
      {updates.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">
          {t("work:noUpdates")}
        </p>
      ) : (
        <ul className="divide-y divide-border" aria-label={t("work:recent")}>
          {updates.map((update) => (
            <StreamUpdate
              key={`${update.kind}:${update.updateId}`}
              update={update}
              organizationSlug={organizationSlug}
            />
          ))}
        </ul>
      )}
    </>
  );
}

/** An update in the stream: who, when, and on what, then what they wrote. */
function StreamUpdate({
  update,
  organizationSlug,
}: {
  update: UpdateRow;
  organizationSlug: string;
}) {
  const { t, i18n } = useTranslation();
  // a link only where there is somewhere to go
  const target = !update.slug
    ? null
    : update.kind === "initiative"
      ? {
          to: detailRoute,
          params: { organizationSlug, initiativeSlug: update.slug },
        }
      : projectLink({ slug: update.slug }, organizationSlug);
  // the API's timestamps are strings by the time they reach the page
  const when = new Date(update.createdAt).toLocaleDateString(i18n.language, {
    month: "short",
    day: "numeric",
  });
  return (
    <li className="flex gap-3 py-3">
      <OwnerAvatar name={update.authorName} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          <span className="text-sm font-medium text-foreground">
            {update.authorName ?? t("work:unknown")}
          </span>
          <span>·</span>
          <time dateTime={update.createdAt}>{when}</time>
          {/* what it is on: the initiative itself, or one of the projects it holds */}
          <span>·</span>
          <span>{t("work:on")}</span>
          {update.slug ? (
            <Link
              {...target}
              className="inline-flex min-h-11 min-w-0 items-center font-medium text-foreground hover:underline sm:min-h-0"
            >
              <span className="truncate">{update.name}</span>
            </Link>
          ) : (
            <span className="min-w-0 truncate font-medium text-foreground">
              {update.name}
            </span>
          )}
          <span className="flex-1" />
          <WorkHealth health={update.health} iconOnly />
        </div>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-snug">
          {update.content}
        </p>
      </div>
    </li>
  );
}
