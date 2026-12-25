import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useNavigate } from "@tanstack/react-router";
import { Diamond, GitMerge, GitPullRequest } from "lucide-react";
import { type CSSProperties, memo, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import TaskFlagBadges from "@/components/flag/task-flag-badges";
import TaskHoverPreview, {
  TASK_PREVIEW_CLOSE_DELAY,
  TASK_PREVIEW_OPEN_DELAY,
} from "@/components/kanban-board/task-hover-preview";
import SubtaskOfBadge from "@/components/task/subtask-of-badge";
import TaskAssigneeAvatar from "@/components/task/task-assignee-avatar";
import TaskDueDateBadge from "@/components/task/task-due-date-badge";
import TaskResourceIndicators from "@/components/task/task-resource-indicators";
import { TodoProgressBadge } from "@/components/task/todo-progress-badge";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/preview-card";
import { useDeleteTask } from "@/hooks/mutations/task/use-delete-task";
import useActiveOrganization from "@/hooks/queries/organization/use-active-organization";
import { getPriorityLabel } from "@/lib/i18n/domain";
import {
  intentPrefetchHandlers,
  prefetchTaskNavigation,
} from "@/lib/navigation-prefetch";
import { getPriorityIcon } from "@/lib/priority";
import { toast } from "@/lib/toast";
import queryClient from "@/query-client";
import useBoardStore from "@/store/board";
import useBulkSelectionStore from "@/store/bulk-selection";
import { useUserPreferencesStore } from "@/store/user-preferences";
import type Task from "@/types/task";
import { Button } from "../ui/button";
import { ContextMenu, ContextMenuTrigger } from "../ui/context-menu";

import TaskCardContextMenuContent from "./task-card-context-menu/task-card-context-menu-content";
import TaskCardLabels from "./task-labels";

// The area around it takes the tap too, so a near miss does not open the ticket.
const PR_CONTROL =
  "relative inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground pointer-coarse:after:absolute pointer-coarse:after:-inset-3";

type TaskCardProps = {
  task: Task;
  disableDragDrop?: boolean;
};

export const TaskCardContent = memo(function TaskCardContent({
  task,
  disableDragDrop = false,
  isDragging,
}: TaskCardProps & { isDragging: boolean }) {
  const { t } = useTranslation();

  const boardId = useBoardStore((state) => state.board?.id);
  const boardSlug = useBoardStore((state) => state.board?.slug);
  const { data: organization } = useActiveOrganization();
  const { mutateAsync: deleteTask } = useDeleteTask();
  const navigate = useNavigate();
  const showAssignees = useUserPreferencesStore((state) => state.showAssignees);
  const showPriority = useUserPreferencesStore((state) => state.showPriority);
  const showDueDates = useUserPreferencesStore((state) => state.showDueDates);
  const showLabels = useUserPreferencesStore((state) => state.showLabels);
  const showTaskNumbers = useUserPreferencesStore(
    (state) => state.showTaskNumbers,
  );
  const [isDeleteTaskModalOpen, setIsDeleteTaskModalOpen] = useState(false);
  // From the board payload — fetching per card cost one request + preflight
  // each (186 on a 180-task board).
  const externalLinks = task.externalLinks;
  const toggleSelection = useBulkSelectionStore(
    (state) => state.toggleSelection,
  );
  const isTaskSelected = useBulkSelectionStore((state) =>
    state.selectedTaskIds.has(task.id),
  );
  const isTaskFocused = useBulkSelectionStore(
    (state) => state.focusedTaskId === task.id,
  );

  const pullRequests = useMemo(() => {
    if (!externalLinks) return [];
    return externalLinks.filter((link) => link.resourceType === "pull_request");
  }, [externalLinks]);

  // The pull requests get their own control below, so they are not listed twice.
  const otherResources = useMemo(
    () => ({
      ...task,
      externalLinks: externalLinks?.filter(
        (link) => link.resourceType !== "pull_request",
      ),
      repoLinks: task.repoLinks?.filter(
        (link) => !pullRequests.some((pr) => pr.url === link.url),
      ),
    }),
    [task, externalLinks, pullRequests],
  );

  const getPRInfo = (pr: (typeof pullRequests)[number]) => {
    const isMerged = pr.metadata?.merged === true;
    const isDraft = pr.metadata?.draft === true;

    if (isMerged) {
      return {
        icon: <GitMerge className="h-3 w-3 text-info-foreground" />,
        status: t("tasks:pr.merged"),
        statusClass: "text-info-foreground",
      };
    }

    if (isDraft) {
      return {
        icon: <GitPullRequest className="h-3 w-3 text-muted-foreground" />,
        status: t("tasks:pr.draft"),
        statusClass: "text-muted-foreground",
      };
    }

    return {
      icon: <GitPullRequest className="h-3 w-3 text-success-foreground" />,
      status: t("tasks:pr.open"),
      statusClass: "text-success-foreground",
    };
  };

  function handleTaskCardClick(
    e: React.MouseEvent<HTMLDivElement> | React.KeyboardEvent<HTMLDivElement>,
  ) {
    if (!boardId || !task || !organization) return;

    if ((e as React.MouseEvent).metaKey || (e as React.KeyboardEvent).ctrlKey) {
      toggleSelection(task.id);
      return;
    }

    const currentParams = new URLSearchParams(window.location.search);
    const currentTaskId = currentParams.get("taskId");

    if (currentTaskId === task.id) {
      navigate({
        to: ".",
        search: {},
      });
    } else {
      navigate({
        to: ".",
        search: { taskId: task.id },
      });
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      toggleSelection(task.id);
    }
  };

  const handleDeleteTask = async () => {
    try {
      await deleteTask(task.id);
      queryClient.invalidateQueries({
        queryKey: ["tasks", boardId],
      });
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("tasks:delete.error"),
      );
    } finally {
      toast.success(t("tasks:delete.success"));
    }
  };

  return (
    <>
      {/* The menu content is mounted eagerly on purpose. Base UI reads the
          menu's children synchronously when the contextmenu event fires, so
          deferring it via onOpenChange means the first right-click opens
          nothing. Only the delete dialog below is safe to mount lazily. */}
      <ContextMenu>
        <ContextMenuTrigger asChild>
          {/* #60: the preview wraps the whole card so hovering anywhere on it
              opens the info popover. The component existed but was never
              mounted, so neither the preview nor its delay did anything. */}
          <TaskHoverPreview
            assigneeImage={undefined}
            assigneeName={task.assigneeName ?? undefined}
            boardSlug={boardSlug}
            isDragging={isDragging}
            task={task}
          >
            {/** biome-ignore lint/a11y/noStaticElementInteractions: false positive for onClick and onKeyDown */}
            <div
              onClick={handleTaskCardClick}
              className={`group rounded-lg border bg-card p-3 transition-[background-color,scale] duration-150 ease-out active:scale-[0.98] dark:bg-secondary ${
                disableDragDrop ? "cursor-default" : "cursor-move"
              } ${
                isDragging
                  ? "shadow-lg"
                  : "hover:bg-row-hover dark:hover:bg-input/60"
              } ${
                isTaskSelected
                  ? "border-ring/40 ring-1 ring-inset ring-ring/30"
                  : "border-border dark:border-transparent"
              } ${isTaskFocused ? "ring-2 ring-inset ring-ring/50" : ""}`}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  handleTaskCardClick(e);
                } else if (e.key === "Escape") {
                  handleKeyDown(e);
                }
              }}
            >
              <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                {showPriority && (
                  <span
                    aria-label={getPriorityLabel(
                      task.priority || "no-priority",
                    )}
                    className="shrink-0"
                    data-testid="task-card-priority"
                    role="img"
                    title={getPriorityLabel(task.priority || "no-priority")}
                  >
                    {getPriorityIcon(task.priority ?? "")}
                  </span>
                )}
                {showTaskNumbers ? (
                  <span className="shrink-0 tabular-nums">
                    {boardSlug}-{task.number}
                  </span>
                ) : null}
                {task.milestoneName ? (
                  <span
                    className="inline-flex min-w-0 items-center gap-1"
                    data-testid="task-card-milestone"
                    title={task.milestoneName}
                  >
                    <Diamond className="size-2.5 shrink-0 fill-current" />
                    <span className="truncate">{task.milestoneName}</span>
                  </span>
                ) : null}
                <span className="ml-auto flex shrink-0 items-center gap-2 empty:hidden">
                  <TaskFlagBadges flags={task.flags} />
                  {showAssignees && (
                    <TaskAssigneeAvatar task={task} size="sm" />
                  )}
                </span>
              </div>

              {/* Sits above the title so a child card reads as belonging to its
                parent before the reader parses the title. */}
              {task.parentTask && organization?.id && (
                <SubtaskOfBadge
                  boardId={task.boardId}
                  boardSlug={boardSlug}
                  className="mt-1"
                  organizationId={organization.id}
                  parent={task.parentTask}
                />
              )}

              <div
                className="mt-1 overflow-hidden break-words text-ui font-medium text-foreground"
                style={{
                  display: "-webkit-box",
                  WebkitLineClamp: 3,
                  WebkitBoxOrient: "vertical",
                  wordBreak: "break-word",
                  hyphens: "auto",
                }}
              >
                {task.title}
              </div>

              {/* Only drawn when the ticket has something to say here. */}
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 empty:hidden">
                {showLabels && <TaskCardLabels labels={task.labels} />}
                {showDueDates && task.dueDate && (
                  <TaskDueDateBadge
                    completedAt={task.updatedAt}
                    dueDate={task.dueDate}
                    status={task.status}
                  />
                )}
                <TodoProgressBadge description={task.description} />
                <TaskResourceIndicators task={otherResources} />

                {pullRequests.length === 1 && (
                  <HoverCard
                    closeDelay={TASK_PREVIEW_CLOSE_DELAY}
                    openDelay={TASK_PREVIEW_OPEN_DELAY}
                  >
                    <HoverCardTrigger asChild>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          window.open(pullRequests[0].url, "_blank");
                        }}
                        className={PR_CONTROL}
                      >
                        {getPRInfo(pullRequests[0]).icon}
                        <span>#{pullRequests[0].externalId}</span>
                      </button>
                    </HoverCardTrigger>
                    <HoverCardContent
                      className="w-72 p-3"
                      side="bottom"
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <div className="space-y-2">
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          {getPRInfo(pullRequests[0]).icon}
                          <span>{getPRInfo(pullRequests[0]).status}</span>
                          <span className="text-faint-foreground">•</span>
                          <span>#{pullRequests[0].externalId}</span>
                        </div>
                        <p className="text-sm font-medium leading-snug">
                          {pullRequests[0].title || t("tasks:pr.label")}
                        </p>
                      </div>
                    </HoverCardContent>
                  </HoverCard>
                )}

                {pullRequests.length > 1 &&
                  (() => {
                    const hasOpen = pullRequests.some(
                      (pr) => !pr.metadata?.merged && !pr.metadata?.draft,
                    );
                    const allMerged = pullRequests.every(
                      (pr) => pr.metadata?.merged,
                    );
                    const iconColor = allMerged
                      ? "text-info-foreground"
                      : hasOpen
                        ? "text-success-foreground"
                        : "text-muted-foreground";

                    return (
                      // Opens on tap too: a phone has no hover, and this list
                      // is the card's only way to several pull requests.
                      <Popover
                        closeDelay={TASK_PREVIEW_CLOSE_DELAY}
                        delay={TASK_PREVIEW_OPEN_DELAY}
                        openOnHover
                      >
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            onClick={(e) => e.stopPropagation()}
                            className={PR_CONTROL}
                          >
                            <GitPullRequest
                              className={`h-3 w-3 ${iconColor}`}
                            />
                            <span>
                              {t("tasks:pr.count", {
                                count: pullRequests.length,
                              })}
                            </span>
                          </button>
                        </PopoverTrigger>
                        <PopoverContent
                          className="w-auto min-w-56 max-w-96 p-1"
                          side="bottom"
                          onClick={(e) => e.stopPropagation()}
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          {pullRequests.map((pr, index) => {
                            const prInfo = getPRInfo(pr);
                            const repoMatch = pr.url.match(
                              /github\.com\/([^/]+\/[^/]+)\/pull/,
                            );
                            const repoName = repoMatch ? repoMatch[1] : null;
                            return (
                              <div key={pr.id}>
                                {index > 0 && (
                                  <hr className="border-border my-1" />
                                )}
                                <button
                                  type="button"
                                  onClick={() => window.open(pr.url, "_blank")}
                                  className="w-full px-2 py-1.5 text-left hover:bg-accent rounded-sm transition-colors"
                                >
                                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                    {prInfo.icon}
                                    <span>
                                      {repoName}#{pr.externalId}
                                    </span>
                                  </div>
                                  <p className="text-xs leading-tight line-clamp-2 mt-0.5">
                                    {pr.title || t("tasks:pr.label")}
                                  </p>
                                  <span className="text-xs text-muted-foreground">
                                    {prInfo.status}
                                  </span>
                                </button>
                              </div>
                            );
                          })}
                        </PopoverContent>
                      </Popover>
                    );
                  })()}
              </div>
            </div>
          </TaskHoverPreview>
        </ContextMenuTrigger>

        {boardId && organization && (
          <TaskCardContextMenuContent
            task={task}
            taskCardContext={{
              boardId,
              worskpaceId: organization.id,
            }}
            onDeleteClick={() => setIsDeleteTaskModalOpen(true)}
          />
        )}
      </ContextMenu>

      {/* Mounted only while open: it's triggered from a menu item click, which
          happens on a later render, so lazy mounting is safe here. */}
      {isDeleteTaskModalOpen && (
        <AlertDialog
          open={isDeleteTaskModalOpen}
          onOpenChange={setIsDeleteTaskModalOpen}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("tasks:delete.title")}</AlertDialogTitle>
              <AlertDialogDescription>
                {t("tasks:delete.description")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose>
                <Button variant="outline" size="sm">
                  {t("common:actions.cancel")}
                </Button>
              </AlertDialogClose>
              <AlertDialogClose onClick={handleDeleteTask}>
                <Button variant="destructive" size="sm">
                  {t("tasks:delete.action")}
                </Button>
              </AlertDialogClose>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
});

function TaskCard({ task, disableDragDrop = false }: TaskCardProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id, disabled: disableDragDrop });
  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),

    // Pointer updates arrive every frame. A 250ms transition queues stale
    // transforms behind the cursor and makes pickup/movement feel rubbery.
    transition: isDragging ? "none" : transition,
    opacity: isDragging ? 0.6 : 1,
    touchAction: isDragging ? "none" : "auto",
    zIndex: isDragging ? 999 : "auto",
  };

  return (
    <div
      // Inside the card's edge: the column clips anything drawn outside it.
      className="rounded-lg focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2"
      data-task-id={task.id}
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      {...intentPrefetchHandlers(() =>
        prefetchTaskNavigation(queryClient, task.id),
      )}
    >
      <TaskCardContent
        disableDragDrop={disableDragDrop}
        isDragging={isDragging}
        task={task}
      />
    </div>
  );
}

export default TaskCard;
