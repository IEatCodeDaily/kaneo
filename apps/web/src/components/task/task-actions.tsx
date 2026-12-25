import { useParams } from "@tanstack/react-router";
import { Copy, GitBranch } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import useGetBoard from "@/hooks/queries/board/use-get-board";
import useGetTask from "@/hooks/queries/task/use-get-task";
import { generateBranchName } from "@/lib/branch-name";
import { toast } from "@/lib/toast";
import TaskFollowToggle from "./task-follow-toggle";
import TaskMovePopover from "./task-move-popover";

/** What you can do with a ticket: move it, copy its link or branch, follow it. */
export default function TaskActions({
  taskId,
  boardId,
  organizationId,
}: {
  taskId: string;
  boardId: string;
  organizationId: string;
}) {
  const { t } = useTranslation();
  const { data: task } = useGetTask(taskId);
  const { data: board } = useGetBoard({ id: boardId, organizationId });
  const { organizationSlug } = useParams({ strict: false });

  const copyLink = () => {
    const ticketKey =
      board?.slug && task?.number
        ? `${board.slug.toUpperCase()}-${task.number}`
        : taskId;
    navigator.clipboard.writeText(
      `${window.location.origin}/dashboard/${organizationSlug ?? organizationId}/tickets/${ticketKey}`,
    );
    toast.message(t("tasks:properties.copyTaskLink"));
  };

  // Branch names are a convenience: they imply no repository integration.
  const copyBranch = () => {
    navigator.clipboard.writeText(
      generateBranchName(
        "{slug}-{number}",
        board?.slug,
        task?.number,
        task?.title,
      ),
    );
    toast.message(t("tasks:properties.copyTaskBranch"));
  };

  return (
    <div className="flex shrink-0 items-center gap-1" data-slot="task-actions">
      {task && <TaskMovePopover task={task} organizationId={organizationId} />}
      <Button
        aria-label={t("tasks:properties.copyTaskLink")}
        onClick={copyLink}
        size="icon-sm"
        title={t("tasks:properties.copyTaskLink")}
        variant="ghost"
      >
        <Copy className="size-4" />
      </Button>
      <Button
        aria-label={t("tasks:properties.copyTaskBranch")}
        data-testid="copy-task-branch"
        onClick={copyBranch}
        size="icon-sm"
        title={t("tasks:properties.copyTaskBranch")}
        variant="ghost"
      >
        <GitBranch className="size-4" />
      </Button>
      <TaskFollowToggle taskId={taskId} />
    </div>
  );
}
