import { Link } from "@tanstack/react-router";
import { MoreHorizontalIcon, SignalIcon } from "lucide-react";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import type { ProjectMilestone } from "@/fetchers/project/get-project-milestones";
import type { ProjectTicket } from "@/fetchers/project/get-project-tickets";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/cn";
import {
  type Can,
  type MilestoneActions,
  MilestoneMenu,
  type ProjectDetail,
  plural,
  TicketKey,
  ticketLink,
} from "./project-view";
import { WorkDate } from "./work-date";
import { Dash } from "./work-progress";
import { projectRoute } from "./work-routes";
import { isLate, milestoneState } from "./work-state";
import { WorkStatus } from "./work-status";
import { groupTicketsByMilestone, ticketStage } from "./work-tickets";

const ticketsRoute = `${projectRoute}/tickets`;
const UNASSIGNED = "unassigned";

/** What can be done to a ticket from its row. */
export type TicketActions = {
  move: (ticket: ProjectTicket, milestoneId: string | null) => void;
  remove: (ticket: ProjectTicket) => void;
};

/**
 * The project the tickets belong to; its colour, where it has one, is the
 * milestone shapes'.
 */
type TicketsProject = Partial<Pick<ProjectDetail, "color">> &
  Pick<ProjectDetail, "id" | "slug" | "name" | "status" | "archivedAt">;

/**
 * The project's tickets under their milestones, as the approved set draws them
 * (W20): one card, a group row per milestone (its shape, name, figure, state,
 * date and menu), then its tickets. Tickets with no milestone come last.
 */
export function TicketsTable({
  project,
  tickets,
  milestones,
  organizationSlug,
  now = new Date(),
  can,
  on,
}: {
  project: TicketsProject;
  /** Already filtered and sorted by the caller; grouped here. */
  tickets: ProjectTicket[];
  milestones: ProjectMilestone[];
  organizationSlug: string;
  now?: Date;
  can: Can;
  on: TicketActions & { milestone: MilestoneActions };
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const finished =
    Boolean(project.archivedAt) ||
    project.status === "completed" ||
    project.status === "canceled";
  const groups = groupTicketsByMilestone(tickets, milestones);
  const narrowed = (id: string) => ({
    to: ticketsRoute,
    params: { organizationSlug, projectSlug: project.slug },
    search: { milestone: id },
  });
  const countLine = (milestone: ProjectMilestone) =>
    `${plural(t, "work:ofTickets_one", "work:ofTickets_other", milestone.progress.eligible, { completed: milestone.progress.completed, total: milestone.progress.eligible })} · ${milestone.progress.percent === null ? "—" : `${Math.round(milestone.progress.percent)}%`}`;
  // a milestone past its target and still open wears red; a finished
  // project's milestones never do
  const late = (milestone: ProjectMilestone) =>
    isLate(
      milestone.targetDate,
      Boolean(milestone.completedAt) || finished,
      now,
    );
  // the menus of the last three ticket rows open upward, so they end inside
  // the card
  const order = groups.flatMap((group) => group.tickets);
  const upFrom = Math.max(order.length - 3, 0);

  const heading = (
    <tr className="h-7 text-xs text-muted-foreground">
      <th scope="col" className="w-9" />
      <th scope="col" className="whitespace-nowrap pr-3 text-left font-normal">
        {t("work:name")}
      </th>
      <th scope="col" className="whitespace-nowrap pr-3 text-left font-normal">
        {t("work:status")}
      </th>
      <th scope="col" className="whitespace-nowrap pr-3 text-left font-normal">
        {t("work:priority")}
      </th>
      <th scope="col" className="whitespace-nowrap pr-3 text-left font-normal">
        {t("projects:tickets.sort.dueDate")}
      </th>
      <th scope="col" className="w-14" />
    </tr>
  );

  const priority = (ticket: ProjectTicket) =>
    ticket.priority ? (
      <span className="inline-flex items-center gap-1.5">
        <SignalIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        {t(`work:${ticket.priority}`)}
      </span>
    ) : (
      <Dash />
    );

  if (isMobile) {
    return (
      <Card className="overflow-hidden">
        <ul className="divide-y divide-border" aria-label={t("work:tickets")}>
          {groups.map((group) => (
            <Fragment key={group.milestone?.id ?? UNASSIGNED}>
              <li className="px-3 py-2">
                <div className="flex items-center gap-2">
                  {group.milestone ? (
                    <>
                      <MilestoneShape
                        color={project.color}
                        late={late(group.milestone)}
                      />
                      <Link
                        {...narrowed(group.milestone.id)}
                        className="flex min-h-11 min-w-0 flex-1 flex-col justify-center font-medium hover:underline"
                      >
                        <span className="truncate">{group.milestone.name}</span>
                        <span className="truncate text-xs font-normal text-muted-foreground">
                          {countLine(group.milestone)}
                        </span>
                      </Link>
                    </>
                  ) : (
                    <span className="flex min-h-11 min-w-0 flex-1 flex-col justify-center font-medium">
                      <span className="truncate">
                        {t("projects:milestones.unassigned")}
                      </span>
                    </span>
                  )}
                  {group.milestone && can.edit && (
                    <MilestoneMenu
                      milestone={group.milestone}
                      label={group.milestone.name}
                      on={on.milestone}
                      reveal={false}
                    />
                  )}
                </div>
                {group.milestone && (
                  <div className="ml-6 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <WorkStatus
                      kind="milestone"
                      status={milestoneState(group.milestone)}
                    />
                    <WorkDate
                      date={group.milestone.targetDate}
                      done={Boolean(group.milestone.completedAt) || finished}
                      now={now}
                    />
                  </div>
                )}
              </li>
              {group.tickets.map((ticket) => (
                <li key={ticket.id} className="ml-6 py-2">
                  <div className="flex items-center gap-2">
                    <Link
                      {...ticketLink(ticket, organizationSlug)}
                      className="flex min-h-11 min-w-0 flex-1 items-center gap-2 hover:underline"
                    >
                      <TicketKey>{ticket.key}</TicketKey>
                      <span className="truncate">{ticket.title}</span>
                    </Link>
                    {can.edit && (
                      <TicketMenu
                        ticket={ticket}
                        milestones={milestones}
                        organizationSlug={organizationSlug}
                        on={on}
                        reveal={false}
                      />
                    )}
                  </div>
                  <div className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <WorkStatus
                      kind="ticket"
                      status={ticket.status}
                      archived={Boolean(ticket.archivedAt)}
                    />
                    {priority(ticket)}
                    <WorkDate
                      date={ticket.dueDate}
                      done={ticketStage(ticket.status) === "done" || finished}
                      now={now}
                    />
                  </div>
                </li>
              ))}
            </Fragment>
          ))}
        </ul>
      </Card>
    );
  }

  return (
    <Card className="overflow-hidden">
      <table
        className="w-full border-collapse tabular-nums"
        aria-label={t("work:tickets")}
      >
        <thead>{heading}</thead>
        {groups.map((group) => (
          <tbody key={group.milestone?.id ?? UNASSIGNED}>
            {group.milestone ? (
              <tr className="group h-11 hover:bg-row-hover">
                <th
                  scope="rowgroup"
                  colSpan={4}
                  className="pr-3 pl-4 align-middle text-left font-normal"
                >
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <MilestoneShape
                        color={project.color}
                        late={late(group.milestone)}
                      />
                      <Link
                        {...narrowed(group.milestone.id)}
                        className="flex min-w-0 flex-col justify-center gap-px text-sm font-semibold hover:underline"
                      >
                        <span className="truncate">{group.milestone.name}</span>
                        <span className="truncate text-xs font-normal text-muted-foreground">
                          {countLine(group.milestone)}
                        </span>
                      </Link>
                    </span>
                    <WorkStatus
                      kind="milestone"
                      status={milestoneState(group.milestone)}
                    />
                    <WorkDate
                      date={group.milestone.targetDate}
                      done={Boolean(group.milestone.completedAt) || finished}
                      now={now}
                    />
                  </span>
                </th>
                <td />
                <td className="align-middle text-right">
                  {can.edit && (
                    <MilestoneMenu
                      milestone={group.milestone}
                      label={group.milestone.name}
                      on={on.milestone}
                    />
                  )}
                </td>
              </tr>
            ) : (
              <tr className="h-11 hover:bg-row-hover">
                <th
                  scope="rowgroup"
                  colSpan={4}
                  className="pr-3 pl-4 align-middle text-left font-normal"
                >
                  <span className="text-sm font-medium text-muted-foreground">
                    {t("projects:milestones.unassigned")}
                  </span>
                </th>
                <td className="align-middle">
                  <Dash />
                </td>
                <td />
              </tr>
            )}
            {group.tickets.map((ticket) => (
              <tr key={ticket.id} className="group h-8 hover:bg-row-hover">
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
                  {priority(ticket)}
                </td>
                <td className="whitespace-nowrap pr-3 align-middle">
                  <WorkDate
                    date={ticket.dueDate}
                    done={ticketStage(ticket.status) === "done" || finished}
                    now={now}
                  />
                </td>
                <td className="align-middle text-right">
                  {can.edit && (
                    <TicketMenu
                      ticket={ticket}
                      milestones={milestones}
                      organizationSlug={organizationSlug}
                      on={on}
                      up={order.indexOf(ticket) >= upFrom}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </Card>
  );
}

/**
 * A milestone's level shape (W10): a diamond in the project's identity colour,
 * filled red when the milestone is past its target and still open.
 */
function MilestoneShape({
  color,
  late,
}: {
  color?: string | null;
  late: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-3 shrink-0 rotate-45 rounded-sm border-2 border-current"
      data-shape="milestone"
      data-slot="work-shape"
      style={{
        backgroundColor: late ? "currentColor" : undefined,
        color: late
          ? "var(--tone-red)"
          : color
            ? `color-mix(in srgb, var(--foreground) var(--id-mix), ${color})`
            : "var(--muted-foreground)",
      }}
    />
  );
}

/**
 * What can be done to a ticket from its row: open it, move it to another
 * milestone, or take it off the project. The menu names the ticket first.
 * Hidden until the row is hovered or focused on a desk; always there where
 * there is no hover.
 */
function TicketMenu({
  ticket,
  milestones,
  organizationSlug,
  on,
  up = false,
  reveal = true,
}: {
  ticket: ProjectTicket;
  milestones: ProjectMilestone[];
  organizationSlug: string;
  on: TicketActions;
  /**
   * Open upward: the menu of one of the last rows would otherwise run past
   * the card.
   */
  up?: boolean;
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
            aria-label={t("work:rowActions", { name: ticket.title })}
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
      <DropdownMenuContent align="end" side={up ? "top" : "bottom"}>
        <DropdownMenuGroup>
          <DropdownMenuLabel className="whitespace-nowrap">
            {`${ticket.key} · ${ticket.title}`}
          </DropdownMenuLabel>
          <DropdownMenuItem
            render={<Link {...ticketLink(ticket, organizationSlug)} />}
          >
            {t("work:open")}
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t("work:milestone")}</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={ticket.projectMilestoneId ?? UNASSIGNED}
            onValueChange={(value) =>
              on.move(ticket, value === UNASSIGNED ? null : String(value))
            }
          >
            <DropdownMenuRadioItem value={UNASSIGNED} closeOnClick>
              {t("projects:milestones.unassigned")}
            </DropdownMenuRadioItem>
            {milestones.map((milestone) => (
              <DropdownMenuRadioItem
                key={milestone.id}
                value={milestone.id}
                closeOnClick
              >
                {milestone.name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={() => on.remove(ticket)}>
            {t("work:removeFromProject")}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
