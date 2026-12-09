import {
  ArrowUpDownIcon,
  ChartGanttIcon,
  ChevronDownIcon,
  KanbanIcon,
  ListIcon,
  PlusIcon,
  SearchIcon,
  Ticket,
} from "lucide-react";
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type TicketActions,
  TicketsTable,
} from "@/components/work/project-tickets-view";
import {
  type MilestoneActions,
  type ProjectDetail,
  useProjectEdit,
} from "@/components/work/project-view";
import { useMilestoneActions } from "@/components/work/use-milestone-actions";
import { WriteError } from "@/components/work/work-form";
import { DEFAULT_STATUS_NAMES } from "@/constants/task-statuses";
import type { ProjectMilestone } from "@/fetchers/project/get-project-milestones";
import type { ProjectTicket } from "@/fetchers/project/get-project-tickets";
import useAddProjectTicket from "@/hooks/mutations/project/use-add-project-ticket";
import useAssignProjectTicketMilestone from "@/hooks/mutations/project/use-assign-project-ticket-milestone";
import useRemoveProjectTicket from "@/hooks/mutations/project/use-remove-project-ticket";
import useGetProjectMilestones from "@/hooks/queries/project/use-get-project-milestones";
import ProjectTicketRow from "./project-ticket-row";
import {
  canonicalStatusGroups,
  defaultProjectTicketFilters,
  filterAndSortProjectTickets,
  type ProjectTicketFilters,
  type ProjectTicketSort,
  type ProjectTicketView,
} from "./project-ticket-view-model";

type ProjectTicketsProps = {
  /** The project the tickets belong to; its id keys the saved preferences. */
  project: Pick<
    ProjectDetail,
    "id" | "slug" | "name" | "status" | "archivedAt"
  > &
    Partial<Pick<ProjectDetail, "color">>;
  tickets?: ProjectTicket[];
  milestones?: ProjectMilestone[];
  /** The one milestone the list is narrowed to, when it is. */
  only?: string | null;
  organizationSlug: string;
  isLoading?: boolean;
  error?: boolean;
  /** The day dates are read against; tests pass the one the approved set was drawn for. */
  now?: Date;
  can?: { edit: boolean };
  /** What a row's menu can start; needed only when someone may edit. */
  on?: TicketActions & { milestone: MilestoneActions };
  /** Opens the way to add a ticket; absent for who may not. */
  onAdd?: () => void;
  /** Opens the way to add a milestone; absent for who may not. */
  onAddMilestone?: () => void;
};

type ProjectTicketPreferences = {
  view: ProjectTicketView;
  filters: ProjectTicketFilters;
};

function readPreferences(storageKey: string): ProjectTicketPreferences {
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored) {
      const parsed = JSON.parse(stored) as Partial<ProjectTicketPreferences>;
      return {
        view: parsed.view ?? "list",
        filters: { ...defaultProjectTicketFilters, ...parsed.filters },
      };
    }
  } catch {}
  return { view: "list", filters: defaultProjectTicketFilters };
}

const VIEW_ICONS: Record<ProjectTicketView, typeof ListIcon> = {
  list: ListIcon,
  board: KanbanIcon,
  timeline: ChartGanttIcon,
};

// a bare choice: the word, a chevron, nothing else. It is the select itself that is named.
function BareSelect({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <span className="relative">
      <select
        aria-label={label}
        className="h-8 appearance-none rounded-md border border-input bg-card pr-6 pl-2 text-ui text-foreground hover:bg-accent"
        onChange={(event) => onChange(event.target.value)}
        value={value}
      >
        {children}
      </select>
      <ChevronDownIcon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-muted-foreground"
      />
    </span>
  );
}

function ProjectTicketTimeline({
  organizationSlug,
  tickets,
}: {
  organizationSlug: string;
  tickets: ProjectTicket[];
}) {
  const { t } = useTranslation();
  const dated = tickets.filter((ticket) => ticket.startDate || ticket.dueDate);
  const unscheduled = tickets.filter(
    (ticket) => !ticket.startDate && !ticket.dueDate,
  );
  const endpoints = dated
    .flatMap((ticket) => [ticket.startDate, ticket.dueDate])
    .filter((date): date is string => Boolean(date))
    .sort();
  const minimum = endpoints[0] ? Date.parse(endpoints[0]) : 0;
  const maximum = endpoints.at(-1) ? Date.parse(endpoints.at(-1) as string) : 0;
  const span = Math.max(maximum - minimum, 24 * 60 * 60 * 1000);

  return (
    <div className="space-y-3" data-testid="project-tickets-timeline">
      {endpoints.length > 0 ? (
        <output data-testid="project-ticket-timeline-bounds">
          {`${endpoints[0]?.slice(0, 10)} – ${endpoints.at(-1)?.slice(0, 10)}`}
        </output>
      ) : (
        <p>{t("projects:tickets.timeline.noScheduledWork")}</p>
      )}
      <div
        className="overflow-x-auto"
        data-testid="project-ticket-timeline-dated"
      >
        <div
          className="min-w-[42rem] space-y-2"
          data-testid="project-ticket-timeline-scale"
        >
          {dated.map((ticket) => (
            <div
              className="grid grid-cols-[minmax(12rem,1fr)_minmax(22rem,2fr)] gap-2"
              key={ticket.id}
            >
              <ProjectTicketRow
                organizationSlug={organizationSlug}
                ticket={ticket}
              />
              <div
                className="relative min-h-8 rounded-sm bg-muted"
                data-testid={`project-ticket-timeline-rail-${ticket.id}`}
              >
                <div
                  className="absolute top-1/2 h-3 -translate-y-1/2 rounded-sm bg-primary"
                  data-testid={`project-ticket-timeline-bar-${ticket.id}`}
                  style={{
                    left: `${((Date.parse(ticket.startDate ?? ticket.dueDate ?? "") - minimum) / span) * 100}%`,
                    width: `${Math.max(2, ((Date.parse(ticket.dueDate ?? ticket.startDate ?? "") - Date.parse(ticket.startDate ?? ticket.dueDate ?? "")) / span) * 100)}%`,
                  }}
                  title={`${ticket.startDate?.slice(0, 10) ?? ticket.dueDate?.slice(0, 10)} – ${ticket.dueDate?.slice(0, 10) ?? ticket.startDate?.slice(0, 10)}`}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
      {unscheduled.length > 0 && (
        <div data-testid="project-ticket-timeline-unscheduled">
          <h3>{t("projects:tickets.timeline.unassigned")}</h3>
          {unscheduled.map((ticket) => (
            <ProjectTicketRow
              key={ticket.id}
              organizationSlug={organizationSlug}
              ticket={ticket}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The Tickets tab as it stands: a toolbar (views, search, filters, sort, add)
 * over the tickets in the chosen view. It fetches nothing and writes nothing;
 * the tab around it does. Preferences are saved per project.
 */
export function ProjectTickets({
  project,
  tickets,
  milestones = [],
  only = null,
  organizationSlug,
  isLoading,
  error,
  now,
  can = { edit: false },
  on,
  onAdd,
  onAddMilestone,
}: ProjectTicketsProps) {
  const { t } = useTranslation();
  const storageKey = `project-ticket-preferences:${project.id}`;
  const [preferences, setPreferences] = useState<ProjectTicketPreferences>(() =>
    readPreferences(storageKey),
  );
  const { filters, view } = preferences;

  useEffect(() => setPreferences(readPreferences(storageKey)), [storageKey]);
  useEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify(preferences));
  }, [preferences, storageKey]);

  // narrowed to one milestone: only its tickets, and no other view to switch to
  const scoped = useMemo(
    () =>
      only
        ? (tickets ?? []).filter((ticket) => ticket.projectMilestoneId === only)
        : (tickets ?? []),
    [tickets, only],
  );
  const visible = useMemo(
    () => filterAndSortProjectTickets(scoped, filters),
    [scoped, filters],
  );
  const update = (patch: Partial<ProjectTicketFilters>) =>
    setPreferences((current) => ({
      ...current,
      filters: { ...current.filters, ...patch },
    }));
  const statuses = Array.from(new Set(scoped.map((ticket) => ticket.status)));
  const priorities = Array.from(
    new Set(scoped.map((ticket) => ticket.priority).filter(Boolean)),
  );

  if (isLoading)
    return (
      <div className="space-y-2 p-3" data-testid="project-tickets-loading">
        {[1, 2, 3].map((i) => (
          <Skeleton className="h-12 w-full" key={i} />
        ))}
      </div>
    );
  if (error)
    return (
      <Empty data-testid="project-tickets-error">
        <EmptyHeader>
          <EmptyTitle>{t("projects:tickets.loadError")}</EmptyTitle>
        </EmptyHeader>
      </Empty>
    );

  const viewInUse: ProjectTicketView = only ? "list" : view;

  return (
    <section className="space-y-3" data-testid="project-ticket-shell">
      <div
        className="flex flex-wrap items-center gap-2"
        data-testid="project-ticket-controls"
      >
        {!only && (
          <span className="inline-flex items-center gap-px rounded-md border border-border p-px">
            {(["list", "board", "timeline"] as const).map((option) => {
              const Icon = VIEW_ICONS[option];
              return (
                <Button
                  key={option}
                  size="icon-xs"
                  variant={view === option ? "secondary" : "ghost"}
                  aria-pressed={view === option}
                  aria-label={t(`projects:tickets.views.${option}`)}
                  title={t(`projects:tickets.views.${option}`)}
                  onClick={() =>
                    setPreferences((current) => ({ ...current, view: option }))
                  }
                >
                  <Icon />
                </Button>
              );
            })}
          </span>
        )}
        <span className="text-sm font-medium">{t("work:tickets")}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {scoped.length}
        </span>
        <span className="flex-1" />
        <span className="relative">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            aria-label={t("projects:tickets.filters.search")}
            className="h-8 w-44 pl-8"
            onChange={(event) => update({ search: event.target.value })}
            placeholder={t("projects:tickets.filters.search")}
            value={filters.search}
          />
        </span>
        <BareSelect
          label={t("projects:tickets.filters.status")}
          value={filters.status}
          onChange={(status) => update({ status })}
        >
          <option value="">{t("projects:tickets.filters.status")}</option>
          {statuses.map((status) => (
            <option key={status} value={status}>
              {t(`tasks:status.${status}`, { defaultValue: status })}
            </option>
          ))}
        </BareSelect>
        <BareSelect
          label={t("projects:tickets.filters.priority")}
          value={filters.priority}
          onChange={(priority) => update({ priority })}
        >
          <option value="">{t("projects:tickets.filters.priority")}</option>
          {priorities.map((priority) => (
            <option key={priority} value={priority ?? ""}>
              {t(`work:${priority}`, { defaultValue: priority })}
            </option>
          ))}
        </BareSelect>
        <BareSelect
          label={t("projects:tickets.filters.schedule")}
          value={filters.schedule}
          onChange={(schedule) =>
            update({ schedule: schedule as ProjectTicketFilters["schedule"] })
          }
        >
          <option value="all">{t("projects:tickets.filters.schedule")}</option>
          <option value="scheduled">
            {t("projects:tickets.filters.scheduled")}
          </option>
          <option value="unscheduled">
            {t("projects:tickets.filters.unscheduled")}
          </option>
        </BareSelect>
        <BareSelect
          label={t("projects:tickets.sort.rank")}
          value={filters.sort}
          onChange={(sort) => update({ sort: sort as ProjectTicketSort })}
        >
          <option value="rank">{t("projects:tickets.sort.rank")}</option>
          <option value="title">{t("projects:tickets.sort.title")}</option>
          <option value="priority">
            {t("projects:tickets.sort.priority")}
          </option>
          <option value="dueDate">{t("projects:tickets.sort.dueDate")}</option>
        </BareSelect>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t(
            filters.direction === "asc"
              ? "projects:tickets.sort.directionAsc"
              : "projects:tickets.sort.directionDesc",
          )}
          title={t(
            filters.direction === "asc"
              ? "projects:tickets.sort.directionAsc"
              : "projects:tickets.sort.directionDesc",
          )}
          onClick={() =>
            update({ direction: filters.direction === "asc" ? "desc" : "asc" })
          }
        >
          <ArrowUpDownIcon />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            setPreferences((current) => ({
              ...current,
              filters: defaultProjectTicketFilters,
            }))
          }
        >
          {t("projects:tickets.filters.clear")}
        </Button>
        {onAddMilestone && (
          <Button size="sm" variant="outline" onClick={onAddMilestone}>
            <PlusIcon />
            {t("projects:milestones.add")}
          </Button>
        )}
        {onAdd && (
          <Button size="sm" onClick={onAdd}>
            <PlusIcon />
            {t("projects:tickets.add")}
          </Button>
        )}
      </div>
      {scoped.length === 0 ? (
        <Empty data-testid="project-tickets-empty">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Ticket />
            </EmptyMedia>
            <EmptyTitle>{t("projects:tickets.emptyTitle")}</EmptyTitle>
            <EmptyDescription>
              {t("projects:tickets.emptyDescription")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : visible.length === 0 ? (
        <Empty data-testid="project-tickets-filtered-empty">
          <EmptyHeader>
            <EmptyTitle>{t("projects:tickets.emptyFilteredTitle")}</EmptyTitle>
            <EmptyDescription>
              {t("projects:tickets.emptyFilteredDescription")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : viewInUse === "board" ? (
        <ProjectTicketBoard
          organizationSlug={organizationSlug}
          tickets={visible}
        />
      ) : viewInUse === "timeline" ? (
        <ProjectTicketTimeline
          organizationSlug={organizationSlug}
          tickets={visible}
        />
      ) : (
        <div data-testid="project-tickets-list">
          <TicketsTable
            project={project}
            tickets={visible}
            milestones={milestones}
            organizationSlug={organizationSlug}
            now={now}
            can={can}
            on={
              on ?? {
                move: () => {},
                remove: () => {},
                milestone: {
                  editMilestone: () => {},
                  completeMilestone: () => {},
                  reopenMilestone: () => {},
                  deleteMilestone: () => {},
                },
              }
            }
          />
        </div>
      )}
    </section>
  );
}

function ProjectTicketBoard({
  organizationSlug,
  tickets,
}: {
  organizationSlug: string;
  tickets: ProjectTicket[];
}) {
  const { t } = useTranslation();
  const groups = canonicalStatusGroups(tickets);
  // A project spans boards, so it groups by the seeded statuses every board
  // has; custom statuses fall into "Other".
  const canonicalStatuses = Object.keys(DEFAULT_STATUS_NAMES);
  const canonical = new Set<string>(canonicalStatuses);
  const other = tickets.filter((ticket) => !canonical.has(ticket.status));
  return (
    <div
      className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4"
      data-testid="project-tickets-board"
    >
      {canonicalStatuses.map((status) => (
        <div data-testid={`project-ticket-board-${status}`} key={status}>
          <h3>{t(`tasks:status.${status}`, { defaultValue: status })}</h3>
          {(groups[status] ?? []).map((ticket) => (
            <ProjectTicketRow
              key={ticket.id}
              organizationSlug={organizationSlug}
              ticket={ticket}
            />
          ))}
        </div>
      ))}
      {other.length > 0 && (
        <div data-testid="project-ticket-board-other">
          <h3>{t("projects:tickets.board.otherStatus")}</h3>
          {other.map((ticket) => (
            <ProjectTicketRow
              key={ticket.id}
              organizationSlug={organizationSlug}
              ticket={ticket}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** The way to add a ticket that already exists on a board: by its id. */
function AddTicketForm({
  projectId,
  pending,
  error,
  onClose,
}: {
  projectId: string;
  pending: boolean;
  error: Error | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const add = useAddProjectTicket();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const taskId = String(form.get("taskId") ?? "").trim();
    if (!taskId) return;
    add.mutate({ id: projectId, taskId }, { onSuccess: onClose });
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{t("projects:tickets.add")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit}>
          <div className="grid gap-3">
            <label htmlFor="project-ticket-id" className="grid gap-1 text-sm">
              {t("projects:tickets.boardKey")}
              <Input id="project-ticket-id" name="taskId" required />
            </label>
            <WriteError error={error} />
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={onClose}>
              {t("work:cancel")}
            </Button>
            <Button type="submit" size="sm" loading={pending}>
              {t("projects:tickets.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The Tickets tab as the route shows it: it fetches the milestones, decides who
 * may write, and owns every write a row's menu can start.
 */
export function ProjectTicketsTab({
  project,
  tickets,
  organizationSlug,
  now,
  only = null,
  isLoading,
  error,
}: {
  project: Pick<
    ProjectDetail,
    "id" | "slug" | "name" | "status" | "archivedAt" | "viewerPrivilege"
  > &
    Partial<Pick<ProjectDetail, "color">>;
  tickets: ProjectTicket[];
  organizationSlug: string;
  now?: Date;
  only?: string | null;
  isLoading?: boolean;
  error?: boolean;
}) {
  const { data: milestones = [] } = useGetProjectMilestones(project.id);
  const edit = useProjectEdit(project);
  const milestone = useMilestoneActions(project.id);
  const assign = useAssignProjectTicketMilestone();
  const remove = useRemoveProjectTicket();
  const add = useAddProjectTicket();
  const [adding, setAdding] = useState(false);
  return (
    <>
      <ProjectTickets
        project={project}
        tickets={tickets}
        milestones={milestones}
        only={only}
        organizationSlug={organizationSlug}
        now={now}
        isLoading={isLoading}
        error={error}
        can={{ edit }}
        on={{
          move: (ticket, milestoneId) =>
            assign.mutate({
              projectId: project.id,
              taskId: ticket.id,
              projectMilestoneId: milestoneId,
            }),
          remove: (ticket) =>
            remove.mutate({ id: project.id, taskId: ticket.id }),
          milestone: milestone.on,
        }}
        onAdd={edit ? () => setAdding(true) : undefined}
        onAddMilestone={edit ? milestone.on.addMilestone : undefined}
      />
      {milestone.dialogs}
      {adding && (
        <AddTicketForm
          projectId={project.id}
          pending={add.isPending}
          error={add.error}
          onClose={() => setAdding(false)}
        />
      )}
    </>
  );
}

export default ProjectTickets;
