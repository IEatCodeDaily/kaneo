import { Link } from "@tanstack/react-router";
import {
  ArrowUpRightIcon,
  CalendarDaysIcon,
  ChevronRightIcon,
  Link2Icon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  SignalIcon,
  UsersIcon,
} from "lucide-react";
import { type FormEvent, Fragment, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import type { HeaderPathItem } from "@/components/common/header-path";
import ArchiveProjectDialog from "@/components/project/archive-project-dialog";
import ProjectContextualResources from "@/components/project/project-contextual-resources";
import ProjectPropertiesForm, {
  type ProjectPropertiesFormProject,
} from "@/components/project/project-properties-form";
import type { ProjectRowData } from "@/components/project/project-row";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { Textarea } from "@/components/ui/textarea";
import type { ProjectMilestone } from "@/fetchers/project/get-project-milestones";
import type { ProjectTicket } from "@/fetchers/project/get-project-tickets";
import useArchiveProject from "@/hooks/mutations/project/use-archive-project";
import useCreateProjectUpdate from "@/hooks/mutations/project/use-create-project-update";
import {
  useCompleteProjectMilestone,
  useCreateProjectMilestone,
  useDeleteProjectMilestone,
  useReopenProjectMilestone,
  useUpdateProjectMilestone,
} from "@/hooks/mutations/project/use-project-milestone-mutations";
import useGetLatestProjectUpdate from "@/hooks/queries/project/use-get-latest-project-update";
import useGetProjectMilestones from "@/hooks/queries/project/use-get-project-milestones";
import useGetProjectUpdates from "@/hooks/queries/project/use-get-project-updates";
import { useIsMobile } from "@/hooks/use-mobile";
import { useOrganizationPermission } from "@/hooks/use-organization-permission";
import { cn } from "@/lib/cn";
import { formatDateShort, formatRelativeTime } from "@/lib/format";
import { WorkDate } from "./work-date";
import { Choice, WriteError } from "./work-form";
import { Owner, OwnerAvatar } from "./work-owner";
import { WorkHeader, WorkProperty, WorkSection } from "./work-page";
import { Dash, WorkProgress } from "./work-progress";
import { detailRoute, listRoute, projectRoute } from "./work-routes";
import { milestoneState } from "./work-state";
import { WorkStat, WorkStats } from "./work-stats";
import { WorkHealth, WorkStatus } from "./work-status";
import {
  groupTicketsByMilestone,
  projectFigures,
  ticketStage,
} from "./work-tickets";

/** What the server says about one project, including where it sits. */
export type ProjectDetail = ProjectRowData & {
  description: string | null;
  successCriteria: string | null;
  leadUserId: string | null;
  leadTeamId: string | null;
  icon: string | null;
  color: string | null;
  /** Who in the organization may edit the project, whoever is looking. */
  orgPrivilege: string | null;
  /** What the viewer may do with it. */
  viewerPrivilege: string | null;
  /** The initiative it is part of, when there is one the viewer may see. */
  initiative: { id: string; name: string; slug: string } | null;
};

export type ProjectLatest = {
  health: string | null;
  createdAt: string | Date;
};

export type ProjectUpdateItem = {
  id: string;
  content: string;
  health: string | null;
  createdAt: string | Date;
  authorName: string | null;
};

const ticketsRoute = `${projectRoute}/tickets`;
const ticketRoute =
  "/dashboard/organization/$organizationSlug/board/$boardSlug/task/$taskId";

type Translate = ReturnType<typeof useTranslation>["t"];

/**
 * A count's words. Each key is written out, so the key-coverage gate can see
 * it; the translator comes in, because a helper is no place for a hook.
 */
function plural(t: Translate, one: string, other: string, count: number) {
  return t(count === 1 ? one : other, { count });
}

const ticketLink = (
  ticket: ProjectTicket,
  organizationSlug: string,
  extra?: { "aria-label"?: string },
) => ({
  to: ticketRoute,
  params: {
    organizationSlug,
    boardSlug: ticket.boardSlug,
    taskId: ticket.id,
  },
  ...extra,
});

/**
 * The page's path in the header: the Work list, then the initiative the project
 * is part of, then the project.
 */
export function useProjectPath(
  project: Pick<ProjectDetail, "name" | "initiative">,
  organizationSlug: string,
): HeaderPathItem[] {
  const { t } = useTranslation();
  return [
    {
      label: t("work:context"),
      link: <Link to={listRoute} params={{ organizationSlug }} />,
    },
    ...(project.initiative
      ? [
          {
            label: project.initiative.name,
            link: (
              <Link
                to={detailRoute}
                params={{
                  organizationSlug,
                  initiativeSlug: project.initiative.slug,
                }}
              />
            ),
          },
        ]
      : []),
    { label: project.name },
  ];
}

type Can = { edit: boolean };
type On = {
  edit: () => void;
  archive: () => void;
  addMilestone: () => void;
  editMilestone: (milestone: ProjectMilestone) => void;
  completeMilestone: (milestone: ProjectMilestone) => void;
  reopenMilestone: (milestone: ProjectMilestone) => void;
  deleteMilestone: (milestone: ProjectMilestone) => void;
  publish: () => void;
};

/** The page, given everything it shows: no fetching, so it can be read as it stands. */
export function ProjectPage({
  project,
  tickets,
  milestones,
  latest,
  updates,
  resources,
  organizationSlug,
  now = new Date(),
  can,
  on,
}: {
  project: ProjectDetail;
  tickets: ProjectTicket[];
  milestones: ProjectMilestone[];
  latest: ProjectLatest | null;
  updates: ProjectUpdateItem[];
  /** The project's linked resources, with their own ways in and out. */
  resources: ReactNode;
  organizationSlug: string;
  now?: Date;
  can: Can;
  on: On;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const [openId, setOpenId] = useState<string | null>(null);
  const live = !project.archivedAt;
  const finished =
    !live || project.status === "completed" || project.status === "canceled";
  const figures = projectFigures({
    progress: project.progress,
    tickets,
    milestones,
    now,
  });
  const held = new Map(
    groupTicketsByMilestone(tickets, milestones).map((group) => [
      group.milestone?.id ?? "",
      group.tickets,
    ]),
  );
  const percent = (value: number | null) =>
    value === null ? "—" : `${Math.round(value)}%`;

  return (
    <div className="space-y-4">
      <WorkHeader
        title={project.name}
        properties={
          <>
            <WorkStatus
              kind="project"
              status={project.status}
              archived={!live}
            />
            {finished ? (
              <Dash />
            ) : (
              <WorkHealth health={latest?.health ?? null} />
            )}
            <Owner name={project.leadUserName} />
            {project.leadTeamName && (
              <WorkProperty icon={<UsersIcon aria-hidden="true" />}>
                {project.leadTeamName}
              </WorkProperty>
            )}
            <WorkProperty icon={<CalendarDaysIcon aria-hidden="true" />}>
              {project.startDate && (
                <span>{formatDateShort(project.startDate)}</span>
              )}
              {project.startDate && " – "}
              <WorkDate date={project.targetDate} done={finished} now={now} />
            </WorkProperty>
            {project.priority && (
              <WorkProperty icon={<SignalIcon aria-hidden="true" />}>
                {t(`work:${project.priority}`)}
              </WorkProperty>
            )}
            {project.initiative && (
              <WorkProperty icon={<Link2Icon aria-hidden="true" />}>
                {t("work:inInitiative")}{" "}
                <Link
                  to={detailRoute}
                  params={{
                    organizationSlug,
                    initiativeSlug: project.initiative.slug,
                  }}
                  className="hover:underline"
                >
                  {project.initiative.name}
                </Link>
              </WorkProperty>
            )}
          </>
        }
        actions={
          live &&
          can.edit && (
            <>
              <Button size="sm" variant="outline" onClick={on.edit}>
                <PencilIcon />
                {t("projects:actions.edit")}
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
                    <DropdownMenuItem onClick={on.archive}>
                      {t("projects:actions.archive")}
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )
        }
      />

      <WorkStats>
        <WorkStat
          label={t("work:statTicketsDone")}
          value={percent(figures.done.percent)}
          caption={
            figures.done.eligible > 0
              ? t("work:of", {
                  completed: figures.done.completed,
                  total: figures.done.eligible,
                })
              : undefined
          }
          line={{ kind: "bar", percent: figures.done.percent ?? 0 }}
        />
        <WorkStat
          label={t("work:statMilestonesComplete")}
          value={percent(figures.milestones.percent)}
          caption={
            figures.milestones.total > 0
              ? t("work:of", {
                  completed: figures.milestones.completed,
                  total: figures.milestones.total,
                })
              : undefined
          }
          line={{ kind: "bar", percent: figures.milestones.percent ?? 0 }}
        />
        <WorkStat
          label={t("work:statTicketsInProgress")}
          value={figures.inProgress.count}
          caption={
            figures.inProgress.total > 0
              ? plural(
                  t,
                  "work:ofTicketsTotal_one",
                  "work:ofTicketsTotal_other",
                  figures.inProgress.total,
                )
              : undefined
          }
          line={{ kind: "segments", items: figures.inProgress.segments }}
        />
        <WorkStat
          label={t("work:statMilestonesOverdue")}
          value={figures.overdue.count}
          tone={figures.overdue.count > 0 ? "red" : undefined}
          caption={
            figures.overdue.total > 0
              ? plural(
                  t,
                  "work:ofMilestonesTotal_one",
                  "work:ofMilestonesTotal_other",
                  figures.overdue.total,
                )
              : undefined
          }
          line={{ kind: "segments", items: figures.overdue.segments }}
        />
      </WorkStats>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <section className="min-w-0 flex-1">
          <WorkSection
            title={t("projects:milestones.title")}
            count={milestones.length}
          >
            {live && can.edit && (
              <Button size="sm" onClick={on.addMilestone}>
                <PlusIcon />
                {t("projects:milestones.add")}
              </Button>
            )}
          </WorkSection>
          {milestones.length === 0 ? (
            <p className="py-2 text-sm text-muted-foreground">
              {t("projects:milestones.emptyTitle")}
            </p>
          ) : isMobile ? (
            <ul
              className="divide-y divide-border"
              aria-label={t("projects:milestones.title")}
            >
              {milestones.map((milestone) => (
                <Fragment key={milestone.id}>
                  <StackedMilestone
                    milestone={milestone}
                    project={project}
                    held={held.get(milestone.id) ?? []}
                    open={openId === milestone.id}
                    onToggle={setOpenId}
                    now={now}
                    organizationSlug={organizationSlug}
                    live={live}
                    finished={finished}
                    can={can}
                    on={on}
                  />
                  {openId === milestone.id &&
                    (held.get(milestone.id) ?? []).map((ticket) => (
                      <StackedTicket
                        key={ticket.id}
                        ticket={ticket}
                        organizationSlug={organizationSlug}
                        now={now}
                      />
                    ))}
                </Fragment>
              ))}
            </ul>
          ) : (
            <table
              className="w-full border-collapse tabular-nums"
              aria-label={t("projects:milestones.title")}
            >
              <thead>
                <tr className="h-7 text-xs text-muted-foreground">
                  <th scope="col" className="w-9" />
                  <th
                    scope="col"
                    className="whitespace-nowrap pr-3 text-left font-normal"
                  >
                    {t("work:name")}
                  </th>
                  <th
                    scope="col"
                    className="whitespace-nowrap pr-3 text-left font-normal"
                  >
                    {t("work:status")}
                  </th>
                  <th
                    scope="col"
                    className="whitespace-nowrap pr-3 text-left font-normal"
                  >
                    {t("work:target")}
                  </th>
                  <th
                    scope="col"
                    className="whitespace-nowrap pr-3 text-left font-normal"
                  >
                    {t("work:tickets")}
                  </th>
                  <th scope="col" className="w-7" />
                </tr>
              </thead>
              <tbody>
                {milestones.map((milestone) => (
                  <Fragment key={milestone.id}>
                    <MilestoneRow
                      milestone={milestone}
                      project={project}
                      held={held.get(milestone.id) ?? []}
                      open={openId === milestone.id}
                      onToggle={setOpenId}
                      now={now}
                      organizationSlug={organizationSlug}
                      live={live}
                      finished={finished}
                      can={can}
                      on={on}
                    />
                    {openId === milestone.id &&
                      (held.get(milestone.id) ?? []).map((ticket) => (
                        <TicketRow
                          key={ticket.id}
                          ticket={ticket}
                          organizationSlug={organizationSlug}
                          now={now}
                        />
                      ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}

          <WorkSection
            title={t("work:projectUpdates")}
            count={updates.length}
            className="mt-6"
          >
            {live && can.edit && (
              <Button size="sm" onClick={on.publish}>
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
            <ul
              className="divide-y divide-border"
              aria-label={t("work:projectUpdates")}
            >
              {updates.map((update) => (
                <UpdateItem key={update.id} update={update} now={now} />
              ))}
            </ul>
          )}
        </section>

        <aside
          className="w-full shrink-0 lg:w-64"
          aria-label={t("work:properties")}
        >
          <WorkSection title={t("work:properties")} />
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="text-muted-foreground">{t("work:lastUpdate")}</dt>
              <dd>
                {latest ? (
                  <time dateTime={new Date(latest.createdAt).toISOString()}>
                    {formatRelativeTime(latest.createdAt, undefined, now)}
                  </time>
                ) : (
                  <Dash />
                )}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("work:success")}</dt>
              <dd className="leading-snug">
                {project.successCriteria ?? t("work:none")}
              </dd>
            </div>
          </dl>
          {live && can.edit && (
            <Button
              size="sm"
              variant="ghost"
              className="mt-4"
              onClick={on.archive}
            >
              {t("projects:actions.archive")}
            </Button>
          )}
          <div className="mt-6">{resources}</div>
        </aside>
      </div>
    </div>
  );
}

const milestoneLink = (
  milestone: ProjectMilestone,
  project: { slug: string },
  organizationSlug: string,
  className?: string,
) => ({
  to: ticketsRoute,
  params: { organizationSlug, projectSlug: project.slug },
  // the milestone's own tickets, narrowed to it
  search: { milestone: milestone.id },
  className,
});

function MilestoneMenu({
  milestone,
  label,
  on,
}: {
  milestone: ProjectMilestone;
  label: string;
  on: On;
}) {
  const { t } = useTranslation();
  const done = Boolean(milestone.completedAt);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t("work:rowActions", { name: label })}
            className="text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
          >
            <MoreHorizontalIcon />
          </Button>
        }
      />
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={() => on.editMilestone(milestone)}>
            {t("projects:milestones.edit")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() =>
              done
                ? on.reopenMilestone(milestone)
                : on.completeMilestone(milestone)
            }
          >
            {t(
              done
                ? "projects:milestones.reopen"
                : "projects:milestones.complete",
            )}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => on.deleteMilestone(milestone)}>
            {t("projects:milestones.delete")}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function MilestoneRow({
  milestone,
  project,
  held,
  open,
  onToggle,
  now,
  organizationSlug,
  live,
  finished,
  can,
  on,
}: {
  milestone: ProjectMilestone;
  project: { slug: string };
  held: ProjectTicket[];
  open: boolean;
  onToggle: (id: string | null) => void;
  now: Date;
  organizationSlug: string;
  live: boolean;
  /** A finished project's milestones are never overdue. */
  finished: boolean;
} & {
  can: Can;
  on: On;
}) {
  const { t } = useTranslation();
  const done = Boolean(milestone.completedAt);
  return (
    <tr className="group h-11 hover:bg-row-hover">
      <td className="pr-1 align-middle">
        {held.length > 0 ? (
          <Button
            size="icon-sm"
            variant="ghost"
            className={cn("text-muted-foreground", open && "rotate-90")}
            aria-expanded={open}
            aria-label={plural(
              t,
              open ? "work:hideTickets_one" : "work:showTickets_one",
              open ? "work:hideTickets_other" : "work:showTickets_other",
              held.length,
            )}
            onClick={() => onToggle(open ? null : milestone.id)}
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
          {...milestoneLink(
            milestone,
            project,
            organizationSlug,
            "flex min-w-0 flex-col justify-center gap-px font-medium hover:underline",
          )}
        >
          <span className="truncate">{milestone.name}</span>
          {milestone.description && (
            <span className="truncate text-xs font-normal text-muted-foreground">
              {milestone.description}
            </span>
          )}
        </Link>
      </td>
      <td className="whitespace-nowrap pr-3 align-middle">
        <WorkStatus kind="milestone" status={milestoneState(milestone)} />
      </td>
      <td className="whitespace-nowrap pr-3 align-middle">
        <WorkDate
          date={milestone.targetDate}
          done={done || finished}
          now={now}
        />
      </td>
      <td className="whitespace-nowrap pr-3 align-middle">
        <WorkProgress progress={milestone.progress} done={done} />
      </td>
      <td className="align-middle text-right">
        {live && can.edit && (
          <MilestoneMenu milestone={milestone} label={milestone.name} on={on} />
        )}
      </td>
    </tr>
  );
}

/** A ticket under its milestone: its key and name open it on its board. */
function TicketRow({
  ticket,
  organizationSlug,
  now,
}: {
  ticket: ProjectTicket;
  organizationSlug: string;
  now: Date;
}) {
  const { t } = useTranslation();
  const done = ticketStage(ticket.status) === "done";
  return (
    <tr className="group h-8 hover:bg-row-hover">
      <td className="pr-1 align-middle" />
      <td className="w-full max-w-0 pr-3 align-middle">
        <Link
          {...ticketLink(ticket, organizationSlug)}
          className="flex min-w-0 items-center gap-2 hover:underline"
        >
          <span className="shrink-0 text-xs text-muted-foreground">
            {ticket.key}
          </span>
          <span className="truncate">{ticket.title}</span>
        </Link>
      </td>
      <td className="whitespace-nowrap pr-3 align-middle">
        <WorkStatus
          kind="ticket"
          status={ticket.status}
          archived={Boolean(ticket.archivedAt)}
        />
      </td>
      <td className="whitespace-nowrap pr-3 align-middle">
        <WorkDate date={ticket.dueDate} done={done} now={now} />
      </td>
      <td />
      <td className="align-middle text-right">
        <Button
          size="icon-sm"
          variant="ghost"
          className="text-muted-foreground"
          render={
            <Link
              {...ticketLink(ticket, organizationSlug, {
                "aria-label": t("work:openNamed", { name: ticket.title }),
              })}
            />
          }
        >
          <ArrowUpRightIcon />
        </Button>
      </td>
    </tr>
  );
}

function StackedMilestone({
  milestone,
  project,
  held,
  open,
  onToggle,
  now,
  organizationSlug,
  live,
  finished,
  can,
  on,
}: {
  milestone: ProjectMilestone;
  project: { slug: string };
  held: ProjectTicket[];
  open: boolean;
  onToggle: (id: string | null) => void;
  now: Date;
  organizationSlug: string;
  live: boolean;
  /** A finished project's milestones are never overdue. */
  finished: boolean;
} & {
  can: Can;
  on: On;
}) {
  const { t } = useTranslation();
  const done = Boolean(milestone.completedAt);
  return (
    <li className="py-2">
      <div className="flex items-center gap-2">
        {held.length > 0 ? (
          <Button
            size="icon-sm"
            variant="ghost"
            className={cn("text-muted-foreground", open && "rotate-90")}
            aria-expanded={open}
            aria-label={plural(
              t,
              open ? "work:hideTickets_one" : "work:showTickets_one",
              open ? "work:hideTickets_other" : "work:showTickets_other",
              held.length,
            )}
            onClick={() => onToggle(open ? null : milestone.id)}
          >
            <ChevronRightIcon />
          </Button>
        ) : (
          <span className="block size-7" />
        )}
        <Link
          {...milestoneLink(
            milestone,
            project,
            organizationSlug,
            "flex min-h-11 min-w-0 flex-1 flex-col justify-center font-medium hover:underline",
          )}
        >
          <span className="truncate">{milestone.name}</span>
          {milestone.description && (
            <span className="truncate text-xs font-normal text-muted-foreground">
              {milestone.description}
            </span>
          )}
        </Link>
        {live && can.edit && (
          <MilestoneMenu milestone={milestone} label={milestone.name} on={on} />
        )}
      </div>
      <div className="ml-6 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <WorkStatus kind="milestone" status={milestoneState(milestone)} />
        <WorkDate
          date={milestone.targetDate}
          done={done || finished}
          now={now}
        />
        <WorkProgress progress={milestone.progress} done={done} />
      </div>
    </li>
  );
}

function StackedTicket({
  ticket,
  organizationSlug,
  now,
}: {
  ticket: ProjectTicket;
  organizationSlug: string;
  now: Date;
}) {
  const done = ticketStage(ticket.status) === "done";
  return (
    <li className="ml-6 py-2">
      <Link
        {...ticketLink(ticket, organizationSlug)}
        className="flex min-h-11 min-w-0 items-center gap-2 hover:underline"
      >
        <span className="shrink-0 text-xs text-muted-foreground">
          {ticket.key}
        </span>
        <span className="truncate">{ticket.title}</span>
      </Link>
      <div className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <WorkStatus
          kind="ticket"
          status={ticket.status}
          archived={Boolean(ticket.archivedAt)}
        />
        <WorkDate date={ticket.dueDate} done={done} now={now} />
      </div>
    </li>
  );
}

/** One update: who wrote it, when, how things stood, and what they wrote. */
function UpdateItem({ update, now }: { update: ProjectUpdateItem; now: Date }) {
  const { t } = useTranslation();
  return (
    <li className="flex items-start gap-3 py-3" data-slot="update-card">
      <OwnerAvatar name={update.authorName} />
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span className="truncate text-foreground">
            {update.authorName ?? t("work:unknown")}
          </span>
          <span>·</span>
          <time dateTime={new Date(update.createdAt).toISOString()}>
            {formatRelativeTime(update.createdAt, undefined, now)}
          </time>
          <WorkHealth health={update.health} iconOnly />
        </p>
        <p className="mt-1 line-clamp-2 break-words text-ui leading-snug">
          {update.content}
        </p>
      </div>
    </li>
  );
}

/** The whole page as the route shows it: it fetches, decides who may write, and owns the dialogs. */
export function ProjectView({
  project,
  tickets,
  organizationId,
  organizationSlug,
  now,
}: {
  project: ProjectDetail;
  /** The project's tickets, fetched by the route, which also counts them for its tab. */
  tickets: ProjectTicket[];
  organizationId: string;
  organizationSlug: string;
  now?: Date;
}) {
  const { t } = useTranslation();
  const { canUpdateProjects } = useOrganizationPermission();
  const live = !project.archivedAt;
  // the same two checks the server makes: the organization's permission and the project's own privilege
  const edit =
    live &&
    canUpdateProjects() &&
    (project.viewerPrivilege === "edit" ||
      project.viewerPrivilege === "manage");
  const milestones = useGetProjectMilestones(project.id).data ?? [];
  const { data: latest } = useGetLatestProjectUpdate({
    projectId: project.id,
  }) as { data?: ProjectLatest };
  const { data: updates = [] } = useGetProjectUpdates({
    projectId: project.id,
  }) as { data?: ProjectUpdateItem[] };
  const create = useCreateProjectMilestone();
  const update = useUpdateProjectMilestone();
  const complete = useCompleteProjectMilestone();
  const reopen = useReopenProjectMilestone();
  const remove = useDeleteProjectMilestone();
  const archive = useArchiveProject();
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [form, setForm] = useState<{ current?: ProjectMilestone } | null>(null);
  const [deleting, setDeleting] = useState<ProjectMilestone | null>(null);
  const [publishing, setPublishing] = useState(false);

  const on: On = {
    edit: () => setEditing(true),
    archive: () => setArchiving(true),
    addMilestone: () => setForm({}),
    editMilestone: (milestone) => setForm({ current: milestone }),
    completeMilestone: (milestone) =>
      complete.mutate({ projectId: project.id, milestoneId: milestone.id }),
    reopenMilestone: (milestone) =>
      reopen.mutate({ projectId: project.id, milestoneId: milestone.id }),
    deleteMilestone: (milestone) => setDeleting(milestone),
    publish: () => setPublishing(true),
  };

  return (
    <>
      <ProjectPage
        project={project}
        tickets={tickets}
        milestones={milestones}
        latest={latest ?? null}
        updates={updates}
        organizationSlug={organizationSlug}
        now={now}
        can={{ edit }}
        on={on}
        resources={
          <ProjectContextualResources
            projectId={project.id}
            organizationId={organizationId}
            organizationSlug={organizationSlug}
          />
        }
      />
      {form && (
        <MilestoneForm
          current={form.current}
          pending={create.isPending || update.isPending}
          error={create.error ?? update.error}
          onClose={() => setForm(null)}
          onSubmit={(fields) => {
            if (form.current)
              update.mutate({
                ...fields,
                projectId: project.id,
                milestoneId: form.current.id,
              });
            else create.mutate({ ...fields, projectId: project.id });
            setForm(null);
          }}
        />
      )}
      {deleting && (
        <AlertDialog
          open
          onOpenChange={(open) =>
            !open && !remove.isPending && setDeleting(null)
          }
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t("projects:milestones.deleteTitle")}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t("projects:milestones.deleteDescription")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <WriteError error={remove.error} />
            <AlertDialogFooter>
              <Button
                disabled={remove.isPending}
                variant="outline"
                size="sm"
                render={<AlertDialogClose />}
              >
                {t("work:cancel")}
              </Button>
              <Button
                disabled={remove.isPending}
                size="sm"
                onClick={() => {
                  remove.mutate(
                    { projectId: project.id, milestoneId: deleting.id },
                    { onSuccess: () => setDeleting(null) },
                  );
                }}
              >
                {t("projects:milestones.delete")}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      {publishing && (
        <PublishForm
          projectId={project.id}
          onClose={() => setPublishing(false)}
        />
      )}
      <ArchiveProjectDialog
        open={archiving}
        projectName={project.name}
        isPending={archive.isPending}
        onClose={() => setArchiving(false)}
        onConfirm={() =>
          archive.mutate(
            { id: project.id },
            { onSuccess: () => setArchiving(false) },
          )
        }
      />
      {editing && (
        <Dialog open onOpenChange={(open) => !open && setEditing(false)}>
          <DialogContent size="lg">
            <DialogHeader>
              <DialogTitle>{t("projects:actions.edit")}</DialogTitle>
            </DialogHeader>
            <ProjectPropertiesForm
              project={{
                ...project,
                leadUserId: project.leadUserId ?? "",
                // the column is free text; the form sends back only what it was given
                orgPrivilege:
                  project.orgPrivilege as ProjectPropertiesFormProject["orgPrivilege"],
              }}
            />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function MilestoneForm({
  current,
  pending,
  error,
  onClose,
  onSubmit,
}: {
  current?: ProjectMilestone;
  pending: boolean;
  error: Error | null;
  onClose: () => void;
  onSubmit: (fields: {
    name: string;
    description: string | null;
    targetDate: string | null;
    rank: number;
  }) => void;
}) {
  const { t } = useTranslation();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit({
      name: String(form.get("name") ?? "").trim(),
      description: String(form.get("description") ?? "").trim() || null,
      targetDate: String(form.get("targetDate") ?? "") || null,
      rank: Number.parseInt(String(form.get("rank") ?? "0"), 10) || 0,
    });
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>
            {current
              ? t("projects:milestones.edit")
              : t("projects:milestones.add")}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={submit}>
          <div className="grid gap-3">
            <label htmlFor="milestone-name" className="grid gap-1 text-sm">
              {t("projects:milestones.name")}
              <Input
                id="milestone-name"
                name="name"
                defaultValue={current?.name}
                required
                maxLength={200}
              />
            </label>
            <label
              htmlFor="milestone-description"
              className="grid gap-1 text-sm"
            >
              {t("projects:milestones.description")}
              <Input
                id="milestone-description"
                name="description"
                defaultValue={current?.description ?? ""}
                maxLength={2000}
              />
            </label>
            <label htmlFor="milestone-target" className="grid gap-1 text-sm">
              {t("projects:milestones.targetDate")}
              <Input
                id="milestone-target"
                name="targetDate"
                type="date"
                defaultValue={current?.targetDate ?? ""}
              />
            </label>
            <label htmlFor="milestone-rank" className="grid gap-1 text-sm">
              {t("projects:milestones.rank")}
              <Input
                id="milestone-rank"
                name="rank"
                type="number"
                min={0}
                defaultValue={current?.rank ?? 0}
              />
            </label>
            <WriteError error={error} />
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={onClose}>
              {t("work:cancel")}
            </Button>
            <Button type="submit" size="sm" loading={pending}>
              {t("work:save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PublishForm({
  projectId,
  onClose,
}: {
  projectId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const publish = useCreateProjectUpdate();
  const [health, setHealth] = useState<"on-track" | "at-risk" | "off-track">(
    "on-track",
  );
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    publish.mutate(
      { id: projectId, content: String(form.get("content") ?? ""), health },
      { onSuccess: onClose },
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !publish.isPending && onClose()}
    >
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{t("work:publish")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit}>
          <div className="grid gap-3">
            <Choice
              label={t("work:health")}
              value={health}
              onChange={setHealth}
              options={(["on-track", "at-risk", "off-track"] as const).map(
                (value) => ({ value, label: t(`work:${value}`) }),
              )}
            />
            <label
              htmlFor="project-update-content"
              className="grid gap-1 text-sm"
            >
              {t("work:content")}
              <Textarea
                id="project-update-content"
                name="content"
                required
                maxLength={20000}
              />
            </label>
            <WriteError error={publish.error} />
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={onClose}>
              {t("work:cancel")}
            </Button>
            <Button type="submit" size="sm" loading={publish.isPending}>
              {t("work:publish")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
