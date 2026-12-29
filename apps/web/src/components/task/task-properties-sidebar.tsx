import { Archive, CalendarDays, Github, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import TaskCardLabels from "@/components/kanban-board/task-labels";
import { Button } from "@/components/ui/button";
import { useGetColumns } from "@/hooks/queries/column/use-get-columns";
import useGetGithubIntegration from "@/hooks/queries/github-integration/use-get-github-integration";
import useGetLabelsByTask from "@/hooks/queries/label/use-get-labels-by-task";
import { useGetActiveOrganizationMembers } from "@/hooks/queries/organization-members/use-get-active-organization-members";
import useGetTask from "@/hooks/queries/task/use-get-task";
import { useOrganizationPermission } from "@/hooks/use-organization-permission";
import { cn } from "@/lib/cn";
import { getColumnIcon } from "@/lib/column";
import { isCompletedStatus } from "@/lib/due-date-status";
import { formatDateShort } from "@/lib/format";
import { getPriorityLabel, getStatusDisplayLabel } from "@/lib/i18n/domain";
import { getPriorityIcon } from "@/lib/priority";
import { resolveAssignee } from "@/lib/resolve-assignee";
import {
  canSelectLabelSource,
  isRepoLabel,
  labelSourceAttribute,
} from "./label-source";
import TaskAssigneeAvatar from "./task-assignee-avatar";
import TaskAssigneePopover from "./task-assignee-popover";
import TaskDueDateBadge from "./task-due-date-badge";
import TaskDueDatePopover from "./task-due-date-popover";
import TaskLabelsPopover from "./task-labels-popover";
import TaskPriorityPopover from "./task-priority-popover";
import TaskStartDatePopover from "./task-start-date-popover";
import TaskStatusPopover from "./task-status-popover";

type TaskPropertiesSidebarProps = {
  taskId: string | undefined;
  boardId: string;
  organizationId: string;
  className?: string;
  /** Always the wrapping row; otherwise a column from `lg` up. */
  compact?: boolean;
};

/**
 * The facts about a ticket, each one a button that changes it. One list: a
 * wrapping row in the drawer and on phones, a column beside the ticket page.
 */
export default function TaskPropertiesSidebar({
  taskId,
  boardId,
  organizationId,
  className,
  compact = false,
}: TaskPropertiesSidebarProps) {
  const { t } = useTranslation();
  const { canManageTasks } = useOrganizationPermission();
  const { data: task } = useGetTask(taskId ?? "");
  const { data: columns = [] } = useGetColumns(boardId);
  const { data: organizationMembers } =
    useGetActiveOrganizationMembers(organizationId);
  const { data: taskLabels = [] } = useGetLabelsByTask(taskId ?? "");
  const { data: boardIntegration } = useGetGithubIntegration(boardId);

  if (!task) return <div className={className} />;

  const labels = taskLabels.filter((label) =>
    canSelectLabelSource(label.source, Boolean(boardIntegration)),
  );
  const column = columns.find(
    ({ id, slug }) => slug === task.status || id === task.status,
  );
  // The slug answers until the columns have loaded.
  const closed =
    (column?.isFinal ?? isCompletedStatus(task.status)) ||
    Boolean(task.archivedAt);
  const member = organizationMembers?.members?.find(
    ({ userId }) => userId === task.userId,
  )?.user;
  // A user or a team; the shared rule is in lib/resolve-assignee.
  const { label: assigneeLabel, hasAssignee } = resolveAssignee({
    task,
    memberName: member?.name,
    unassignedLabel: t("tasks:popover.assignee.unassigned"),
    teamFallbackLabel: t("tasks:popover.assignee.team"),
  });

  // Both groups flow in one wrapping row until there is a column for them.
  const group = cn("contents", !compact && "lg:flex lg:flex-col lg:gap-1");
  // Every glyph sits in the width of the avatar, so the names line up.
  const row =
    "min-w-0 max-w-full justify-start gap-2 px-2 font-normal pointer-coarse:text-ui [&>svg]:mx-0! [&>svg]:w-5!";
  const empty = "text-muted-foreground";
  const heading = (text: string, action?: ReactNode) =>
    compact ? null : (
      <div className="mt-4 hidden h-7 items-center justify-between pl-2 first:mt-0 lg:flex">
        <h2 className="font-medium text-muted-foreground text-xs">{text}</h2>
        {action}
      </div>
    );

  return (
    <div className={className} data-slot="task-properties-sidebar">
      <div
        className={cn(
          "flex flex-wrap items-center gap-1",
          !compact && "lg:block",
        )}
      >
        {heading(t("tasks:properties.title"))}
        <div className={group}>
          <TaskStatusPopover task={task}>
            <Button
              className={row}
              data-testid="task-status-trigger"
              size="sm"
              variant="ghost"
            >
              <span className="relative inline-flex w-5 shrink-0 items-center justify-center">
                {getColumnIcon(
                  task.status ?? "",
                  column?.isFinal ?? false,
                  column?.icon,
                )}
                {task.archivedAt && (
                  <Archive
                    aria-hidden="true"
                    className="-right-1.5 -bottom-1 absolute size-3 rounded-full bg-background text-muted-foreground"
                    data-testid="detail-status-archived"
                  />
                )}
              </span>
              <span className="truncate">
                {getStatusDisplayLabel(task.status ?? "", column?.name)}
              </span>
            </Button>
          </TaskStatusPopover>
          <TaskPriorityPopover task={task}>
            <Button className={row} size="sm" variant="ghost">
              {getPriorityIcon(task.priority ?? "")}
              <span className="truncate">
                {getPriorityLabel(task.priority ?? "")}
              </span>
            </Button>
          </TaskPriorityPopover>
          <TaskAssigneePopover task={task} organizationId={organizationId}>
            <Button
              className={cn(row, !hasAssignee && empty)}
              data-testid="task-assignee-trigger"
              size="sm"
              variant="ghost"
            >
              {/* The name is right beside it. */}
              <span aria-hidden="true" className="shrink-0">
                <TaskAssigneeAvatar
                  closed={closed}
                  size="sm"
                  task={{
                    ...task,
                    assigneeName: member?.name ?? task.assigneeName,
                    assigneeImage: member?.image ?? null,
                  }}
                />
              </span>
              <span className="truncate">{assigneeLabel}</span>
            </Button>
          </TaskAssigneePopover>
          <TaskStartDatePopover task={task}>
            <Button
              className={cn(row, !task.startDate && empty)}
              size="sm"
              variant="ghost"
            >
              <CalendarDays className="size-3.5 text-muted-foreground" />
              {task.startDate
                ? formatDateShort(task.startDate)
                : t("tasks:properties.startDate")}
            </Button>
          </TaskStartDatePopover>
          <TaskDueDatePopover task={task}>
            <Button
              className={cn(row, !task.dueDate && empty)}
              size="sm"
              variant="ghost"
            >
              {task.dueDate ? (
                <TaskDueDateBadge
                  className="gap-2 text-ui [&_svg]:mx-0! [&_svg]:h-3.5! [&_svg]:w-5!"
                  completedAt={task.updatedAt}
                  dueDate={task.dueDate}
                  status={closed}
                />
              ) : (
                <>
                  <CalendarDays className="size-3.5" />
                  {t("tasks:sort.fields.dueDate")}
                </>
              )}
            </Button>
          </TaskDueDatePopover>
        </div>

        {heading(
          t("tasks:properties.labels"),
          canManageTasks() && (
            <TaskLabelsPopover task={task} organizationId={organizationId}>
              <Button
                aria-label={t("tasks:properties.labels")}
                className={empty}
                size="icon-sm"
                title={t("tasks:properties.labels")}
                variant="ghost"
              >
                <Plus className="size-3.5" />
              </Button>
            </TaskLabelsPopover>
          ),
        )}
        <div className={group} data-testid="task-labels-list">
          {labels.map((label) => (
            <TaskLabelsPopover
              key={label.id}
              task={task}
              organizationId={organizationId}
            >
              <Button
                className={row}
                data-label-source={labelSourceAttribute(label.source)}
                size="sm"
                title={
                  isRepoLabel(label.source)
                    ? `${label.name} — ${t("tasks:labels.fromRepository")}`
                    : label.name
                }
                variant="ghost"
              >
                <TaskCardLabels labels={[label]} />
                {/* #147: a repository's label carries its mark. */}
                {isRepoLabel(label.source) && (
                  <>
                    <Github
                      aria-hidden="true"
                      className="size-3 text-muted-foreground"
                      data-testid="label-repo-mark"
                    />
                    <span className="sr-only">
                      {t("tasks:labels.fromRepository")}
                    </span>
                  </>
                )}
              </Button>
            </TaskLabelsPopover>
          ))}
          {canManageTasks() && (
            <span className={cn("contents", !compact && "lg:hidden")}>
              <TaskLabelsPopover task={task} organizationId={organizationId}>
                <Button className={cn(row, empty)} size="sm" variant="ghost">
                  <Plus className="size-3.5" />
                  {t("tasks:properties.labels")}
                </Button>
              </TaskLabelsPopover>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
