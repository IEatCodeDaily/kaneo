import { Link } from "@tanstack/react-router";
import {
  ArrowUpRightIcon,
  ChevronRightIcon,
  Link2Icon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  SignalIcon,
  UsersIcon,
} from "lucide-react";
import {
  type FormEvent,
  Fragment,
  type ReactNode,
  useId,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import type { HeaderPathItem } from "@/components/common/header-path";
import ArchiveProjectDialog from "@/components/project/archive-project-dialog";
import ProjectContextualResources from "@/components/project/project-contextual-resources";
import ProjectPropertiesForm, {
  type ProjectPropertiesFormProject,
} from "@/components/project/project-properties-form";
import ProjectResourceLinkDialog from "@/components/project/project-resource-link-dialog";
import type { ProjectRowData } from "@/components/project/project-row";
import { Button } from "@/components/ui/button";
import { Card, CardPanel } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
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
import useGetLatestProjectUpdate from "@/hooks/queries/project/use-get-latest-project-update";
import useGetProjectMilestones from "@/hooks/queries/project/use-get-project-milestones";
import useGetProjectResources from "@/hooks/queries/project/use-get-project-resources";
import useGetProjectUpdates from "@/hooks/queries/project/use-get-project-updates";
import { useIsMobile } from "@/hooks/use-mobile";
import { useOrganizationPermission } from "@/hooks/use-organization-permission";
import { cn } from "@/lib/cn";
import { formatDateShort, formatRelativeTime } from "@/lib/format";
import { useMilestoneActions } from "./use-milestone-actions";
import { WorkDate } from "./work-date";
import { Choice, WriteError } from "./work-form";
import { Owner, OwnerAvatar } from "./work-owner";
import {
  WorkHeader,
  WorkProperty,
  WorkSection,
  WorkVerdict,
} from "./work-page";
import { WorkProgress } from "./work-progress";
import { detailRoute, listRoute, projectRoute } from "./work-routes";
import { milestoneState } from "./work-state";
import { WorkHealth, WorkStatus } from "./work-status";
import { groupTicketsByMilestone, ticketStage } from "./work-tickets";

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

export type Translate = ReturnType<typeof useTranslation>["t"];

/**
 * A count's words. Each key is written out, so the key-coverage gate can see
 * it; the translator comes in, because a helper is no place for a hook.
 */
export function plural(
  t: Translate,
  one: string,
  other: string,
  count: number,
  values: Record<string, number> = {},
) {
  return t(count === 1 ? one : other, { count, ...values });
}

export const ticketLink = (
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
 * A ticket's key as the approved set draws it (W9): mono, muted, six
 * characters wide at least, inside its link so the link is named by it.
 */
export function TicketKey({ children }: { children: string }) {
  return (
    <Kbd className="h-auto min-w-[6ch] rounded-none bg-transparent px-0 font-mono font-normal">
      {children}
    </Kbd>
  );
}

/**
 * The page's path in the header: the Work list, then the initiative the project
 * is part of, then the project.
 */
export function useProjectPath(
  project: Pick<ProjectDetail, "name" | "initiative"> &
    Partial<Pick<ProjectDetail, "slug">>,
  organizationSlug: string,
  /** A milestone of the project the page has open, when one is. */
  openMilestone?: string,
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
    {
      label: project.name,
      // with a milestone of its open under it, the project itself is a step back
      link:
        openMilestone && project.slug ? (
          <Link
            to={projectRoute}
            params={{ organizationSlug, projectSlug: project.slug }}
          />
        ) : undefined,
    },
    // what is open is the last step, and it is not a link
    ...(openMilestone ? [{ label: openMilestone }] : []),
  ];
}

export type Can = { edit: boolean };
/** What can be done to a milestone from a menu. */
export type MilestoneActions = Pick<
  On,
  "editMilestone" | "completeMilestone" | "reopenMilestone" | "deleteMilestone"
>;
type On = {
  edit: () => void;
  archive: () => void;
  addMilestone: () => void;
  editMilestone: (milestone: ProjectMilestone) => void;
  completeMilestone: (milestone: ProjectMilestone) => void;
  reopenMilestone: (milestone: ProjectMilestone) => void;
  deleteMilestone: (milestone: ProjectMilestone) => void;
  publish: () => void;
  /** Opens the way to link a resource; absent where there is none to open. */
  addResource?: () => void;
};

/**
 * What can be done to a project from the top bar (the page's own callbacks,
 * narrowed to the ones the bar starts).
 */
type ProjectBarOn = Pick<
  On,
  "edit" | "archive" | "addMilestone" | "publish" | "addResource"
>;

const FACT_TITLE = "text-sm font-semibold";

/** The page, given everything it shows: no fetching, so it can be read as it stands. */
export function ProjectPage({
  project,
  tickets,
  milestones,
  latest,
  updates,
  resources,
  actions,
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
  /**
   * What can be done here. Left out, the page draws the project's actions
   * under its title; `null` where the frame's top bar draws them instead.
   */
  actions?: ReactNode;
  organizationSlug: string;
  now?: Date;
  can: Can;
  on: On;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const criteriaId = useId();
  const updateId = useId();
  const [openId, setOpenId] = useState<string | null>(null);
  const live = !project.archivedAt;
  const finished =
    !live || project.status === "completed" || project.status === "canceled";
  const held = new Map(
    groupTicketsByMilestone(tickets, milestones).map((group) => [
      group.milestone?.id ?? "",
      group.tickets,
    ]),
  );
  // the newest update is the one the page quotes; the list below holds them all
  const newest = updates[0];
  const criteria = (
    <p className="text-sm break-words">
      {project.successCriteria ?? t("work:none")}
    </p>
  );
  const noUpdate = (
    <p className="text-sm text-muted-foreground">{t("work:noUpdates")}</p>
  );
  // the facts (W18): three panels from 1280; on a phone one card, the newest
  // update open above a fold over the other two
  const facts = isMobile ? (
    <Card>
      <CardPanel inset="none" className="divide-y divide-(--line)">
        <section aria-labelledby={updateId} className="flex flex-col gap-2 p-4">
          <h2 id={updateId} className={FACT_TITLE}>
            {t("work:latestUpdate")}
          </h2>
          {newest ? <LatestUpdate update={newest} now={now} /> : noUpdate}
        </section>
        <details className="group divide-y divide-(--line)">
          <summary className="mx-3 my-2 inline-flex min-h-11 items-center gap-1 rounded-md border border-(--line) py-1 pr-3 pl-2 text-ui font-medium hover:bg-accent">
            <ChevronRightIcon
              aria-hidden="true"
              className="size-4 text-muted-foreground group-open:rotate-90"
            />
            {t("work:success")} · {t("work:resources")}
          </summary>
          <section
            aria-labelledby={criteriaId}
            className="flex flex-col gap-2 p-4"
          >
            <h2 id={criteriaId} className={FACT_TITLE}>
              {t("work:success")}
            </h2>
            {criteria}
          </section>
          <section aria-label={t("work:resources")} className="p-4">
            {resources}
          </section>
        </details>
      </CardPanel>
    </Card>
  ) : (
    <div className="grid max-xl:rounded-2xl max-xl:border max-xl:border-(--line) grid-cols-1 gap-0 divide-y divide-(--line) xl:grid-cols-3 xl:gap-4 xl:divide-y-0 max-xl:divide-y-0">
      <Card
        role="region"
        className="max-xl:rounded-none max-xl:border-0 max-xl:shadow-none"
        aria-labelledby={criteriaId}
      >
        <CardPanel className="flex flex-col gap-2">
          <h2 id={criteriaId} className={FACT_TITLE}>
            {t("work:success")}
          </h2>
          {criteria}
        </CardPanel>
      </Card>
      <Card
        role="region"
        className="max-xl:rounded-none max-xl:border-0 max-xl:shadow-none"
        aria-labelledby={updateId}
      >
        <CardPanel className="flex flex-col gap-2">
          <h2 id={updateId} className={FACT_TITLE}>
            {t("work:latestUpdate")}
          </h2>
          {newest ? <LatestUpdate update={newest} now={now} /> : noUpdate}
        </CardPanel>
      </Card>
      <Card
        role="region"
        className="max-xl:rounded-none max-xl:border-0 max-xl:shadow-none"
        aria-label={t("work:resources")}
      >
        <CardPanel>{resources}</CardPanel>
      </Card>
    </div>
  );

  return (
    <div className="space-y-4">
      <WorkHeader
        title={project.name}
        properties={
          <>
            {project.summary && (
              <p className="basis-full text-sm font-medium">
                {project.summary}
              </p>
            )}
            <WorkVerdict
              className="mt-1 basis-full"
              status={
                <WorkStatus
                  kind="project"
                  status={project.status}
                  archived={!live}
                />
              }
              date={
                <>
                  {project.startDate && (
                    <>
                      <span title={project.startDate}>
                        {formatDateShort(project.startDate)}
                      </span>
                      {" – "}
                    </>
                  )}
                  <WorkDate
                    date={project.targetDate}
                    done={finished}
                    now={now}
                  />
                </>
              }
              owner={<Owner name={project.leadUserName} />}
              // finished work is history: no reported health beside its date
              health={
                finished ? undefined : (
                  <WorkHealth health={latest?.health ?? null} />
                )
              }
            />
            {project.description && (
              <p className="mt-1 basis-full text-sm text-muted-foreground">
                {project.description}
              </p>
            )}
            {project.leadTeamName && (
              <WorkProperty icon={<UsersIcon aria-hidden="true" />}>
                {project.leadTeamName}
              </WorkProperty>
            )}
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
          actions === undefined ? (
            <ProjectActions project={project} can={can} on={on} />
          ) : (
            actions
          )
        }
      />

      {facts}

      <WorkSection
        title={t("projects:milestones.title")}
        count={milestones.length}
      >
        {live && can.edit && milestones.length === 0 && (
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
                    finished={finished}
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
                      finished={finished}
                    />
                  ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}

      <WorkSection title={t("work:projectUpdates")} count={updates.length} />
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
    </div>
  );
}

/**
 * The top bar's actions for a project (W17): Publish update and a More menu
 * of Edit, Add milestone and Archive. Edit and Link resource stand beside them
 * on a desk and sit inside the menu on a phone. Nothing for who may only
 * look, and nothing once the project is archived.
 */
export function ProjectActions({
  project,
  can,
  on,
}: {
  project: Pick<ProjectDetail, "archivedAt">;
  can: Can;
  on: ProjectBarOn;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  if (!can.edit || project.archivedAt) return null;
  return (
    <>
      {!isMobile && (
        <Button size="sm" variant="outline" onClick={on.edit}>
          <PencilIcon />
          {t("projects:actions.edit")}
        </Button>
      )}
      {!isMobile && on.addResource && (
        <Button size="sm" variant="outline" onClick={on.addResource}>
          {t("work:addResource")}
        </Button>
      )}
      <Button size="sm" onClick={on.publish}>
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
            <DropdownMenuItem onClick={on.edit}>
              {t("projects:actions.edit")}
            </DropdownMenuItem>
            {isMobile && on.addResource && (
              <DropdownMenuItem onClick={on.addResource}>
                {t("work:addResource")}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={on.addMilestone}>
              {t("projects:milestones.add")}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={on.archive}>
              {t("projects:actions.archive")}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

/**
 * The newest update, as the approved set quotes it: what was written, then
 * who wrote it and when.
 */
function LatestUpdate({
  update,
  now,
}: {
  update: ProjectUpdateItem;
  now: Date;
}) {
  const { t } = useTranslation();
  return (
    <>
      <p className="text-sm break-words">{update.content}</p>
      <p className="text-xs text-muted-foreground">
        <span className="text-foreground">
          {update.authorName ?? t("work:unknown")}
        </span>
        {" · "}
        <time dateTime={new Date(update.createdAt).toISOString()}>
          {formatRelativeTime(update.createdAt, undefined, now)}
        </time>
      </p>
    </>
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

export function MilestoneMenu({
  milestone,
  label,
  on,
  reveal = true,
}: {
  milestone: ProjectMilestone;
  label: string;
  on: MilestoneActions;
  /** Hidden until the row is hovered or focused, as on a desk. */
  reveal?: boolean;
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
  /** A finished project's tickets are never overdue. */
  finished,
}: {
  ticket: ProjectTicket;
  organizationSlug: string;
  now: Date;
  finished: boolean;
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
          <TicketKey>{ticket.key}</TicketKey>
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
        <WorkDate date={ticket.dueDate} done={done || finished} now={now} />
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
          <MilestoneMenu
            milestone={milestone}
            label={milestone.name}
            on={on}
            reveal={false}
          />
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
  /** A finished project's tickets are never overdue. */
  finished,
}: {
  ticket: ProjectTicket;
  organizationSlug: string;
  now: Date;
  finished: boolean;
}) {
  const done = ticketStage(ticket.status) === "done";
  return (
    <li className="ml-6 py-2">
      <Link
        {...ticketLink(ticket, organizationSlug)}
        className="flex min-h-11 min-w-0 items-center gap-2 hover:underline"
      >
        <TicketKey>{ticket.key}</TicketKey>
        <span className="truncate">{ticket.title}</span>
      </Link>
      <div className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <WorkStatus
          kind="ticket"
          status={ticket.status}
          archived={Boolean(ticket.archivedAt)}
        />
        <WorkDate date={ticket.dueDate} done={done || finished} now={now} />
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

/**
 * Whether this viewer may change the project: the organization's permission,
 * and the privilege the project itself gave them. One answer for every control
 * on its pages.
 */
export function useProjectEdit(
  project: Pick<ProjectDetail, "archivedAt" | "viewerPrivilege">,
) {
  const { canUpdateProjects } = useOrganizationPermission();
  return (
    !project.archivedAt &&
    canUpdateProjects() &&
    (project.viewerPrivilege === "edit" || project.viewerPrivilege === "manage")
  );
}

/**
 * The whole page as the route shows it: it fetches, decides who may write,
 * and owns the dialogs.
 */
export function ProjectView({
  project,
  tickets,
  organizationId,
  organizationSlug,
  now,
  renderActions,
}: {
  project: ProjectDetail;
  /** The project's tickets, fetched by the route, which also counts them for its tab. */
  tickets: ProjectTicket[];
  organizationId: string;
  organizationSlug: string;
  now?: Date;
  /**
   * Draws the top bar's actions where the frame keeps them; without it the
   * page draws them under its title.
   */
  renderActions?: (actions: ReactNode) => ReactNode;
}) {
  const { t } = useTranslation();
  // the same two checks the server makes: the organization's permission and the project's own privilege
  const edit = useProjectEdit(project);
  const milestones = useGetProjectMilestones(project.id).data ?? [];
  const { data: latest } = useGetLatestProjectUpdate({
    projectId: project.id,
  }) as { data?: ProjectLatest };
  const { data: updates = [] } = useGetProjectUpdates({
    projectId: project.id,
  }) as { data?: ProjectUpdateItem[] };
  const archive = useArchiveProject();
  const milestone = useMilestoneActions(project.id);
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [linking, setLinking] = useState(false);

  const on: On = {
    edit: () => setEditing(true),
    archive: () => setArchiving(true),
    publish: () => setPublishing(true),
    addResource: () => setLinking(true),
    ...milestone.on,
  };

  return (
    <>
      {renderActions?.(
        <ProjectActions project={project} can={{ edit }} on={on} />,
      )}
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
        actions={renderActions ? null : undefined}
        resources={
          <ProjectContextualResources
            projectId={project.id}
            organizationId={organizationId}
            organizationSlug={organizationSlug}
          />
        }
      />
      {milestone.dialogs}
      {publishing && (
        <PublishForm
          projectId={project.id}
          onClose={() => setPublishing(false)}
        />
      )}
      {linking && (
        <LinkResourceForm
          projectId={project.id}
          organizationId={organizationId}
          onClose={() => setLinking(false)}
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

/**
 * The way to link a resource from the top bar: the dialog the Resources
 * panel opens, mounted when wanted so its read starts then.
 */
function LinkResourceForm({
  projectId,
  organizationId,
  onClose,
}: {
  projectId: string;
  organizationId: string;
  onClose: () => void;
}) {
  const { data: links = [] } = useGetProjectResources({ projectId });
  return (
    <ProjectResourceLinkDialog
      linked={links}
      onClose={onClose}
      open
      organizationId={organizationId}
      projectId={projectId}
    />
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
