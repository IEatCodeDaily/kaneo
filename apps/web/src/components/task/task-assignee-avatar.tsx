import { User } from "lucide-react";
import { useTranslation } from "react-i18next";
import DefaultAvatar from "@/components/avatar/default-avatar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { getAvatarTone } from "@/lib/avatar-tone";
import { cn } from "@/lib/cn";
import { isTaskCompleted } from "@/lib/due-date-status";
import { getInitials } from "@/lib/get-initials";
import { resolveAssignee } from "@/lib/resolve-assignee";
import useBoardStore from "@/store/board";
import type Task from "@/types/task";

/**
 * The assignee glyph shown on a ticket row/card.
 *
 * Card, list row and backlog row each carried a byte-identical copy of this
 * markup branching on `task.userId` alone, so a ticket assigned to a TEAM
 * rendered the "?" unassigned glyph on every board surface even though the
 * assignment had saved. `userId` and `teamId` are mutually exclusive columns —
 * the shared rule lives in lib/resolve-assignee, and this component is the
 * single place that renders it so the three surfaces cannot drift again.
 */
export function TaskAssigneeAvatar({
  task,
  size = "md",
  closed: knownClosed,
  className,
}: {
  task: Pick<
    Task,
    | "userId"
    | "teamId"
    | "assigneeId"
    | "assigneeName"
    | "assigneeImage"
    | "teamAssigneeName"
    | "status"
    | "archivedAt"
  >;
  /** sm = kanban card (h-5), md = list/backlog rows (h-6). */
  size?: "sm" | "md";
  /** Pass it where tickets of many boards meet: the store holds only one. */
  closed?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  // Closed is the board's call (done, canceled, duplicate or a status of its
  // own), and so is archiving, which leaves the status alone.
  const closed = useBoardStore(
    ({ board }) =>
      knownClosed ??
      (Boolean(task.archivedAt) ||
        isTaskCompleted(task.status, [
          ...(board?.columns ?? []),
          ...(board?.backlogColumns ?? []),
        ])),
  );
  const box = size === "sm" ? "h-5 w-5" : "h-6 w-6";

  const { label, hasAssignee, teamName } = resolveAssignee({
    task,
    unassignedLabel: t("tasks:assignee.unassigned"),
    teamFallbackLabel: t("tasks:popover.assignee.team"),
  });

  if (teamName) {
    return (
      <div
        className={cn(
          "flex items-center justify-center rounded-full",
          box,
          getAvatarTone(task.teamId),
          className,
        )}
        title={label}
        data-testid="task-assignee-team"
      >
        <DefaultAvatar id={task.teamId ?? ""} kind="team" name={teamName} />
        <span className="sr-only">{label}</span>
      </div>
    );
  }

  if (hasAssignee) {
    return (
      <Avatar
        className={cn(
          box,
          getAvatarTone(task.userId, task.assigneeId),
          className,
        )}
        title={label}
        data-testid="task-assignee-user"
      >
        <AvatarImage
          src={task.assigneeImage ?? ""}
          alt={task.assigneeName ?? ""}
        />
        <AvatarFallback className="bg-transparent text-xs font-medium border border-border/30">
          {getInitials(task.assigneeName)}
        </AvatarFallback>
      </Avatar>
    );
  }

  return (
    <div
      aria-label={label}
      className={cn(
        "flex items-center justify-center rounded-full border border-current border-dashed",
        // Nobody has to pick up a closed ticket, so it does not warn.
        closed ? "text-muted-foreground" : "text-warning-foreground",
        box,
        className,
      )}
      role="img"
      title={label}
      data-testid="task-assignee-unassigned"
    >
      <User className="size-3" />
    </div>
  );
}

export default TaskAssigneeAvatar;
