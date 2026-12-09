import { Link } from "@tanstack/react-router";
import {
  ChevronRightIcon,
  CircleDotIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card, CardPanel } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { Tabs, TabsList, TabsPanel, TabsTrigger } from "@/components/ui/tabs";
import type { ProjectMilestone } from "@/fetchers/project/get-project-milestones";
import { cn } from "@/lib/cn";
import { formatDateShort, formatRelativeTime } from "@/lib/format";
import { type MilestoneActions, MilestoneMenu } from "./project-view";
import { ResourceItem, type ResourceRow } from "./resource-list";
import type { UpdateRow } from "./update-card";
import { useMilestoneActions } from "./use-milestone-actions";
import { WorkDate } from "./work-date";
import { Owner, OwnerAvatar } from "./work-owner";
import { WorkSection, WorkVerdict } from "./work-page";
import { WorkProgress } from "./work-progress";
import { detailRoute, projectRoute } from "./work-routes";
import { calendarDate, isLate, milestoneState, type Share } from "./work-state";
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
  /** Carried by the API's rows; the edit form must not blank it. */
  description?: string | null;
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
  leadUserName?: string | null;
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

/** Every figure the Brief reads, each off the initiative's own rollup. */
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
    removeProject: (project: InitiativeProject) => boolean;
  };
  on: {
    includeProject: () => void;
    removeProject: (project: InitiativeProject) => void;
    addResource: () => void;
    publishUpdate: () => void;
  };
};

type Tab = "overview" | "timeline" | "updates";

const STAGES = ["planned", "started", "completed", "canceled"] as const;

/** Soonest target first, a milestone with none last, then by rank. */
const byDue = (a: MilestoneRow, b: MilestoneRow) =>
  (a.targetDate ?? "9999-12-31").localeCompare(b.targetDate ?? "9999-12-31") ||
  a.rank - b.rank;

/** A project's open milestones, soonest first. */
const openMilestones = (project: InitiativeProject) =>
  project.milestones.filter((milestone) => !milestone.completedAt).sort(byDue);

/** Only a started project of a live initiative has a Next up. */
const hasNextUp = (project: InitiativeProject, live: boolean) =>
  live && !project.archivedAt && project.status === "started";

/** The page's milestone, as the project page's menu takes it. */
const asProjectMilestone = (
  milestone: MilestoneRow,
  projectId: string,
): ProjectMilestone => ({
  ...milestone,
  projectId,
  description: milestone.description ?? null,
  completedBy: null,
  createdAt: "",
  updatedAt: "",
});

const projectLink = (
  project: { slug: string },
  organizationSlug: string,
  className?: string,
) => ({
  to: projectRoute,
  params: { organizationSlug, projectSlug: project.slug },
  className,
});

/** An initiative's page: the Brief, then one of three tabs. */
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
  const live = !row.archivedAt;
  const at = now ?? new Date();

  return (
    <>
      <InitiativeBrief row={row} live={live} now={at} />
      {!live && (
        <p className="text-ui text-muted-foreground">
          {t("work:archivedHint")}
        </p>
      )}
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

/**
 * The initiative's ways of writing, for the page's top bar: Edit and Publish
 * update, then a More menu; an archived one offers Restore alone. Nothing for
 * a viewer who may only look.
 */
export function InitiativeBarActions({
  row,
  can,
  on,
}: {
  row: Pick<InitiativeDetail, "archivedAt">;
  can: Pick<InitiativeViewProps["can"], "edit"> & { manage: boolean };
  on: Pick<
    InitiativeViewProps["on"],
    "includeProject" | "addResource" | "publishUpdate"
  > & { edit: () => void; archive: () => void };
}) {
  const { t } = useTranslation();
  if (row.archivedAt) {
    return can.manage ? (
      <Button size="sm" onClick={on.archive}>
        {t("work:restore")}
      </Button>
    ) : null;
  }
  if (!can.edit) return null;
  return (
    <>
      {/* on a phone the button hides and Edit moves into More (initiative.html) */}
      <Button
        size="sm"
        variant="outline"
        className="max-md:hidden"
        onClick={on.edit}
      >
        <PencilIcon />
        {t("work:edit")}
      </Button>
      <Button size="sm" onClick={on.publishUpdate}>
        {t("work:publish")}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              size="icon-sm"
              variant="outline"
              aria-label={t("work:moreActions")}
            >
              <MoreHorizontalIcon />
            </Button>
          }
        />
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            <DropdownMenuItem className="md:hidden" onClick={on.edit}>
              {t("work:edit")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={on.includeProject}>
              {t("work:addProject")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={on.addResource}>
              {t("work:addResource")}
            </DropdownMenuItem>
            {can.manage && (
              <DropdownMenuItem onClick={on.archive}>
                {t("work:archive")}
              </DropdownMenuItem>
            )}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

/**
 * The Brief's head: the name, the objective at 24px, one verdict line, one
 * sentence of progress. No tiles; a count over nothing is not said.
 */
function InitiativeBrief({
  row,
  live,
  now,
}: {
  row: InitiativeDetail;
  live: boolean;
  now: Date;
}) {
  const { t } = useTranslation();
  const { tickets, milestones } = initiativeFigures(row);
  let sentence: string | null = null;
  if (tickets.eligible > 0 && milestones.eligible > 0) {
    // each half counts its own plural: "1 of 1 ticket done · 3 of 3 milestones complete"
    sentence = `${t(
      tickets.eligible === 1
        ? "work:ticketsDone_one"
        : "work:ticketsDone_other",
      { completed: tickets.completed, total: tickets.eligible },
    )} · ${t(
      milestones.eligible === 1
        ? "work:milestonesComplete_one"
        : "work:milestonesComplete_other",
      { completed: milestones.completed, total: milestones.eligible },
    )}`;
  } else if (tickets.eligible > 0) {
    sentence = t(
      tickets.eligible === 1 ? "work:ofTickets_one" : "work:ofTickets_other",
      { completed: tickets.completed, total: tickets.eligible },
    );
  } else if (milestones.eligible > 0) {
    sentence = t(
      milestones.eligible === 1
        ? "work:ofMilestones_one"
        : "work:ofMilestones_other",
      { completed: milestones.completed, total: milestones.eligible },
    );
  }
  return (
    <header data-slot="work-header" className="flex flex-col gap-2 py-2">
      <h1 className="text-xl font-heading font-semibold">{row.name}</h1>
      {row.objective && (
        <p className="max-w-[32ch] font-heading text-2xl leading-8 font-semibold">
          {row.objective}
        </p>
      )}
      <WorkVerdict
        status={
          <WorkStatus kind="initiative" status={row.status} archived={!live} />
        }
        date={<WorkDate date={row.targetDate} done={!live} now={now} />}
        owner={<Owner name={row.ownerName} />}
        health={
          live ? <WorkHealth health={row.latestUpdate?.health} /> : undefined
        }
      />
      {sentence && <p className="text-ui text-muted-foreground">{sentence}</p>}
    </header>
  );
}

/** A named panel: its title, what can be done to it, then its content. */
function Panel({
  title,
  action,
  className,
  children,
}: {
  title: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <Card role="region" aria-labelledby={id} className={className}>
      <CardPanel className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <h2 id={id} className="text-sm font-semibold">
            {title}
          </h2>
          <span className="flex-1" />
          {action}
        </div>
        {children}
      </CardPanel>
    </Card>
  );
}

/** One update, whole: what it says, who wrote it, when, how it was reported. */
function UpdateQuote({ update, now }: { update: UpdateRow; now: Date }) {
  const { t } = useTranslation();
  return (
    <blockquote className="flex flex-col gap-1">
      <p className="whitespace-pre-wrap break-words text-sm leading-5">
        {update.content}
      </p>
      <footer className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <span>{update.authorName ?? t("work:unknown")}</span>
        <span>·</span>
        <time dateTime={update.createdAt}>
          {formatRelativeTime(update.createdAt, undefined, now)}
        </time>
        <WorkHealth health={update.health} />
      </footer>
    </blockquote>
  );
}

/** "3 of 10 tickets", or "No tickets": never "0 of 0". */
function TicketCount({ progress }: { progress: Share }) {
  const { t } = useTranslation();
  return (
    <span className="text-xs font-normal whitespace-nowrap text-muted-foreground">
      {progress.eligible === 0
        ? t("work:noneTickets")
        : t(
            progress.eligible === 1
              ? "work:ofTickets_one"
              : "work:ofTickets_other",
            { completed: progress.completed, total: progress.eligible },
          )}
    </span>
  );
}

/** The first tab: the Brief's panels, the projects by stage, the resources. */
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
  const editable = live && can.edit;
  const [latest, ...earlier] = updates;
  // the earliest open milestone of each started project, soonest first
  const nextUps = row.projects
    .filter((project) => hasNextUp(project, live))
    .flatMap((project) =>
      openMilestones(project)
        .slice(0, 1)
        .map((milestone) => ({ milestone, project })),
    )
    .sort((a, b) => byDue(a.milestone, b.milestone));
  const stages = [
    ...STAGES.map((stage) => ({
      key: stage,
      label: t(`projects:lifecycle.${stage}`),
      projects: row.projects.filter(
        (project) => !project.archivedAt && project.status === stage,
      ),
    })),
    {
      key: "archived",
      label: t("projects:overview.archived"),
      projects: row.projects.filter((project) => project.archivedAt),
    },
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        {/* the two columns end together: the stack's last panel takes the rest */}
        <div className="flex flex-col gap-4 [&>:last-child]:flex-1">
          <Panel title={t("work:success")}>
            <p
              className={cn(
                "text-sm",
                !row.successCriteria && "text-muted-foreground",
              )}
            >
              {row.successCriteria ?? t("work:none")}
            </p>
          </Panel>
          <Panel title={t("work:latestUpdate")}>
            {latest ? (
              <UpdateQuote update={latest} now={now} />
            ) : (
              <p className="text-sm text-muted-foreground">
                {t("work:noUpdates")}
              </p>
            )}
            {earlier.length > 0 && (
              <details className="group">
                <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 text-ui font-medium lg:min-h-8 [&::-webkit-details-marker]:hidden">
                  <ChevronRightIcon
                    aria-hidden="true"
                    className="size-4 text-muted-foreground group-open:rotate-90"
                  />
                  {t(
                    earlier.length === 1
                      ? "work:earlierUpdates_one"
                      : "work:earlierUpdates_other",
                    { count: earlier.length },
                  )}
                </summary>
                <div className="flex flex-col gap-3 pt-2">
                  {earlier.map((update) => (
                    <UpdateQuote
                      key={`${update.kind}:${update.updateId}`}
                      update={update}
                      now={now}
                    />
                  ))}
                </div>
              </details>
            )}
          </Panel>
        </div>
        <Panel title={t("work:nextUp")}>
          {nextUps.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("work:none")}</p>
          ) : (
            <div className="flex flex-col gap-1">
              {nextUps.map(({ milestone, project }) => (
                <NextUpRow
                  key={milestone.id}
                  milestone={milestone}
                  project={project}
                  organizationSlug={organizationSlug}
                  live={live}
                  now={now}
                  editable={editable && can.removeProject(project)}
                />
              ))}
            </div>
          )}
        </Panel>
      </div>

      <section className="flex flex-col gap-2">
        <WorkSection title={t("work:projects")} count={row.projects.length}>
          {editable && (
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
        ) : (
          <div className="flex flex-col gap-4">
            {stages.map(({ key, label, projects }) => {
              // an empty Planned is one line; any other empty stage is left out
              if (projects.length === 0) {
                return key === "planned" ? (
                  <p key={key} className="text-ui text-muted-foreground">
                    {label} <span className="text-xs">{projects.length}</span>
                    {" · "}
                    {t("work:noPlannedProjects")}
                  </p>
                ) : null;
              }
              return (
                <section
                  key={key}
                  aria-label={label}
                  className="flex flex-col gap-2"
                >
                  <h3 className="flex items-center gap-2 text-ui font-semibold">
                    {label}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      {projects.length}
                    </span>
                  </h3>
                  {projects.map((project) => (
                    <ProjectCard
                      key={project.id}
                      project={project}
                      organizationSlug={organizationSlug}
                      live={live}
                      now={now}
                      can={can}
                      on={on}
                    />
                  ))}
                </section>
              );
            })}
          </div>
        )}
      </section>

      <Panel
        title={t("work:resources")}
        action={
          editable ? (
            <Button size="sm" variant="outline" onClick={on.addResource}>
              {t("work:addResource")}
            </Button>
          ) : undefined
        }
      >
        {resources.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("work:noResources")}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {resources.map((resource) => (
              <ResourceItem
                key={resource.id}
                row={resource}
                organizationSlug={organizationSlug}
              />
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

/** A Next up row: one hook instance per project, as every card has. */
function NextUpRow({
  milestone,
  project,
  organizationSlug,
  live,
  now,
  editable,
}: {
  milestone: MilestoneRow;
  project: InitiativeProject;
  organizationSlug: string;
  live: boolean;
  now: Date;
  editable: boolean;
}) {
  const { on, dialogs } = useMilestoneActions(project.id);
  return (
    <>
      <MilestoneItem
        id={`m-${milestone.id}`}
        milestone={milestone}
        project={project}
        organizationSlug={organizationSlug}
        live={live}
        now={now}
        on={editable ? on : undefined}
        namesProject
      />
      {dialogs}
    </>
  );
}

/**
 * One project: its name and menu, then its summary, verdict and Next up on the
 * left and its other open milestones on the right. One card, one
 * useMilestoneActions: its menus and dialogs live here.
 */
function ProjectCard({
  project,
  organizationSlug,
  live,
  now,
  can,
  on,
}: {
  project: InitiativeProject;
  organizationSlug: string;
  live: boolean;
  now: Date;
} & Pick<InitiativeViewProps, "can" | "on">) {
  const { t } = useTranslation();
  const milestoneActions = useMilestoneActions(project.id);
  const finished = !live || isFinished(project);
  const open = openMilestones(project);
  const next = hasNextUp(project, live) ? open[0] : undefined;
  const others = next ? open.slice(1) : open;
  const writable = live && can.edit;
  // milestone writes need the project's own edit privilege, not the initiative's
  const mayEditProject =
    writable && !project.archivedAt && can.removeProject(project);
  return (
    <Card render={<article />}>
      <CardPanel className="grid gap-x-8 gap-y-2 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="flex min-w-0 items-center gap-2 lg:col-span-2">
          <Link
            {...projectLink(
              project,
              organizationSlug,
              "inline-flex min-h-11 min-w-0 items-center text-sm font-semibold hover:underline lg:min-h-0",
            )}
          >
            <span className="truncate">{project.name}</span>
          </Link>
          <TicketCount progress={project.progress} />
          <span className="flex-1" />
          {writable && (
            <RowMenu
              label={project.name}
              link={projectLink(project, organizationSlug)}
              onRemove={
                can.removeProject(project)
                  ? () => on.removeProject(project)
                  : undefined
              }
            />
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          {project.summary && (
            <p className="text-ui text-muted-foreground">{project.summary}</p>
          )}
          <WorkVerdict
            status={
              <WorkStatus
                kind="project"
                status={project.status}
                archived={!!project.archivedAt}
              />
            }
            owner={<OwnerAvatar name={project.leadUserName ?? null} />}
            date={
              project.targetDate ? (
                <WorkDate date={project.targetDate} done={finished} now={now} />
              ) : undefined
            }
            health={
              finished ? undefined : <WorkHealth health={project.health} />
            }
          />
          {next && (
            <p className="text-ui text-muted-foreground">
              {t("work:nextUp")}
              {": "}
              <a
                href={`#m-${next.id}`}
                className="inline-flex min-h-11 items-center gap-1 text-foreground hover:underline lg:min-h-0"
              >
                {next.name}
                <ChevronRightIcon aria-hidden="true" className="size-4" />
              </a>
            </p>
          )}
        </div>
        {(others.length > 0 || project.milestones.length === 0) && (
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-xs font-semibold text-muted-foreground">
              {next
                ? t("work:otherOpenMilestones")
                : t("projects:milestones.title")}
              {next && (
                <>
                  {" "}
                  <span className="font-normal">
                    {t("work:of", {
                      completed: others.length,
                      total: open.length,
                    })}
                  </span>
                </>
              )}
            </p>
            {others.length === 0 ? (
              <p className="text-ui text-muted-foreground">
                {t("work:noMilestones")}
              </p>
            ) : (
              others.map((milestone) => (
                <MilestoneItem
                  key={milestone.id}
                  milestone={milestone}
                  project={project}
                  organizationSlug={organizationSlug}
                  live={live}
                  now={now}
                  on={mayEditProject ? milestoneActions.on : undefined}
                />
              ))
            )}
          </div>
        )}
      </CardPanel>
      {milestoneActions.dialogs}
    </Card>
  );
}

/** One open milestone: its mark, name, count and menu, then its state and date. */
function MilestoneItem({
  milestone,
  project,
  organizationSlug,
  live,
  now,
  on,
  id,
  namesProject = false,
}: {
  milestone: MilestoneRow;
  project: InitiativeProject;
  organizationSlug: string;
  live: boolean;
  now: Date;
  /** The milestone menu's writes; absent for a viewer who may only look. */
  on?: MilestoneActions;
  /** The anchor a card's Next up link lands on. */
  id?: string;
  namesProject?: boolean;
}) {
  const done = !!milestone.completedAt;
  const late = !done && live && isLate(milestone.targetDate, false, now);
  return (
    <div
      id={id}
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 py-1"
    >
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 font-medium">
        <span
          aria-hidden="true"
          className={cn(
            "size-2 shrink-0 rotate-45 rounded-sm",
            done
              ? "bg-tone-green"
              : late
                ? "bg-tone-red"
                : "bg-muted-foreground",
          )}
        />
        <Link
          {...projectLink(
            project,
            organizationSlug,
            "inline-flex min-h-11 items-center hover:underline lg:min-h-0",
          )}
        >
          {milestone.name}
        </Link>
        {namesProject && (
          <span className="text-xs font-normal text-muted-foreground">
            {project.name}
          </span>
        )}
        <TicketCount progress={milestone.progress} />
      </span>
      {on && (
        <MilestoneMenu
          milestone={asProjectMilestone(milestone, project.id)}
          label={milestone.name}
          on={on}
          reveal={false}
        />
      )}
      <span className="col-span-2 ml-4 flex flex-wrap items-center gap-x-2 text-ui text-muted-foreground">
        <WorkStatus kind="milestone" status={milestoneState(milestone)} />
        <WorkDate date={milestone.targetDate} done={done || !live} now={now} />
      </span>
    </div>
  );
}

/** A card's own menu: open the project, or take it out of the initiative. */
function RowMenu({
  link,
  label,
  onRemove,
}: {
  link: { to: string; params: Record<string, string>; className?: string };
  label: string;
  onRemove?: () => void;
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
            className="text-muted-foreground"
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
