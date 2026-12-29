import { useNavigate } from "@tanstack/react-router";
import { Maximize2, X } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import useCreateLabel from "@/hooks/mutations/label/use-create-label";
import { useUpdateTask } from "@/hooks/mutations/task/use-update-task";
import useGetLabelsByOrganization from "@/hooks/queries/label/use-get-labels-by-organization";
import useGetTask from "@/hooks/queries/task/use-get-task";
import { useGetTasks } from "@/hooks/queries/task/use-get-tasks";
import { useDrawerWidth } from "@/hooks/use-drawer-width";
import {
  TASK_DRAWER_DEFAULT_WIDTH,
  TASK_DRAWER_WIDTH_STORAGE_KEY,
} from "@/lib/task-drawer-width";
import { resolveTemplateDate } from "@/lib/task-template-date-offset";

/*
  KFL-86: the drawer body pulls in the whole TipTap/ProseMirror editor via
  task-description + comment-input. This sheet is imported by the board,
  backlog, gantt, calendar and milestone routes, so a static import put the
  editor in the ENTRY chunk for every one of them. The drawer only renders
  after a user opens a ticket, so the content is loaded then.
*/
const TaskDetailsContent = lazy(() => import("./task-details-content"));

import TaskActions from "./task-actions";
import TaskPropertiesSidebar from "./task-properties-sidebar";
import TaskTemplateMenu, { type TaskTemplateData } from "./task-template-menu";
import TaskTopbarControls from "./task-topbar-controls";

type TaskDetailsSheetProps = {
  taskId: string | undefined;
  boardId: string;
  organizationId: string;
  onClose: () => void;
};

export default function TaskDetailsSheet({
  taskId,
  boardId,
  organizationId,
  onClose,
}: TaskDetailsSheetProps) {
  const [currentTaskId, setCurrentTaskId] = useState<string | undefined>(
    taskId,
  );
  const [isOpen, setIsOpen] = useState(Boolean(taskId));

  useEffect(() => {
    if (taskId) {
      // Update taskId immediately without closing/reopening
      setCurrentTaskId(taskId);
      setIsOpen(true);
    } else {
      // Delay clearing to allow exit animation
      const timer = setTimeout(() => {
        setCurrentTaskId(undefined);
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [taskId]);

  // #112: the drawer is resizable by dragging its left edge; width persists.
  const { width, startResize } = useDrawerWidth(
    TASK_DRAWER_WIDTH_STORAGE_KEY,
    TASK_DRAWER_DEFAULT_WIDTH,
  );

  const handleClose = useCallback(() => {
    // Do not keep the drawer visually open while the router processes removal
    // of the taskId search param (which can trigger route/query work).
    setIsOpen(false);
    onClose();
  }, [onClose]);

  return (
    <Sheet open={isOpen} onOpenChange={(open) => !open && handleClose()}>
      <SheetContent
        side="right"
        // #103: the drawer was `lg:max-w-4xl` — 896px, ~62% of a 1440px
        // viewport — which buried the board behind it. One step down keeps
        // the description readable while leaving the board visible.
        size="lg"
        inset="none"
        showCloseButton={false}
        // An explicit width overrides the responsive max-* classes once the
        // user has dragged; until hydration finishes we keep the CSS default.
        style={width ? { width: `${width}px`, maxWidth: "100vw" } : undefined}
      >
        <div
          data-testid="task-drawer-resize-handle"
          onPointerDown={startResize}
          className="absolute inset-y-0 left-0 z-50 w-1.5 cursor-col-resize hover:bg-primary/40 active:bg-primary/60"
        />
        {currentTaskId ? (
          <TaskDetailsPanel
            taskId={currentTaskId}
            boardId={boardId}
            organizationId={organizationId}
            onClose={handleClose}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

/**
 * Ticket header, properties bar and body. The drawer hosts it in a Sheet;
 * Inbox renders the same panel inline so the preview IS the drawer.
 */
export function TaskDetailsPanel({
  taskId,
  boardId,
  organizationId,
  onClose,
}: {
  taskId: string;
  boardId: string;
  organizationId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: task } = useGetTask(taskId);
  const { mutateAsync: updateTask } = useUpdateTask();
  const { mutateAsync: createLabel } = useCreateLabel();
  const { data: organizationLabels = [] } =
    useGetLabelsByOrganization(organizationId);
  const [pendingTemplate, setPendingTemplate] =
    useState<TaskTemplateData | null>(null);
  const { data: board } = useGetTasks(boardId);

  const handleOpenFullPage = () =>
    navigate({
      to: "/dashboard/organization/$organizationSlug/board/$boardSlug/task/$taskId",
      params: {
        organizationSlug: organizationId,
        boardSlug: boardId,
        taskId,
      },
    });

  return (
    <>
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-border bg-background shrink-0">
        {/* #276: on mobile the milestone/flag/sync cluster is wider than the
            drawer, pushing the close button off-screen. Let this group scroll
            horizontally instead, so the actions on the right stay reachable. */}
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <span className="shrink-0 text-sm font-medium text-muted-foreground">
            {board?.slug}-{task?.number}
          </span>
          <TaskTopbarControls
            taskId={taskId}
            boardId={boardId}
            organizationId={organizationId}
          />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {task ? (
            <TaskTemplateMenu
              iconOnly
              organizationId={organizationId}
              onApply={({ data }) => setPendingTemplate(data)}
            />
          ) : null}
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleOpenFullPage}
                  className="text-foreground"
                >
                  <Maximize2 className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {t("tasks:detail.openInFullPage")}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("tasks:detail.close")}
            onClick={onClose}
            className="text-foreground"
          >
            <X className="size-4" />
          </Button>
        </div>
      </div>

      <AlertDialog
        open={Boolean(pendingTemplate)}
        onOpenChange={(open) => !open && setPendingTemplate(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("tasks:templates.applyTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("tasks:templates.applyWarning")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setPendingTemplate(null)}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              onClick={async () => {
                if (task && pendingTemplate) {
                  const statusHint = pendingTemplate.status?.toLowerCase();
                  const templateStatus = statusHint
                    ? board?.columns?.find(
                        (column) =>
                          column.id.toLowerCase() === statusHint ||
                          column.slug?.toLowerCase() === statusHint ||
                          column.name.toLowerCase() === statusHint,
                      )?.slug
                    : undefined;
                  await updateTask({
                    ...task,
                    title: pendingTemplate.title,
                    description: pendingTemplate.description,
                    priority: pendingTemplate.priority,
                    status: templateStatus ?? task.status,
                    startDate:
                      pendingTemplate.startDate ||
                      pendingTemplate.startDateOffset
                        ? (resolveTemplateDate(
                            pendingTemplate.startDate,
                            pendingTemplate.startDateOffset,
                          )?.toISOString() ?? task.startDate)
                        : task.startDate,
                    dueDate:
                      pendingTemplate.dueDate || pendingTemplate.dueDateOffset
                        ? (resolveTemplateDate(
                            pendingTemplate.dueDate,
                            pendingTemplate.dueDateOffset,
                          )?.toISOString() ?? task.dueDate)
                        : task.dueDate,
                  });
                  for (const labelName of pendingTemplate.labels ?? []) {
                    const label = organizationLabels.find(
                      (candidate) =>
                        !candidate.taskId &&
                        candidate.name.toLowerCase() ===
                          labelName.toLowerCase(),
                    );
                    if (label) {
                      await createLabel({
                        name: label.name,
                        color: label.color,
                        taskId: task.id,
                        organizationId,
                      });
                    }
                  }
                }
                setPendingTemplate(null);
              }}
            >
              {t("tasks:templates.apply")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div
        className="flex flex-col flex-1 min-h-0 overflow-hidden"
        key={taskId}
      >
        <div className="flex max-h-[40dvh] shrink-0 items-start justify-between gap-2 overflow-y-auto border-b border-border px-2 py-2">
          <TaskPropertiesSidebar
            taskId={taskId}
            boardId={boardId}
            organizationId={organizationId}
            className="min-w-0 flex-1"
            compact
          />
          <TaskActions
            taskId={taskId}
            boardId={boardId}
            organizationId={organizationId}
          />
        </div>

        <div className="flex-1 overflow-y-auto min-h-0">
          <div className="px-4 py-4">
            <Suspense
              fallback={
                <div className="min-h-[240px] animate-pulse rounded-md bg-muted/20" />
              }
            >
              <TaskDetailsContent
                taskId={taskId}
                boardId={boardId}
                organizationId={organizationId}
              />
            </Suspense>
          </div>
        </div>
      </div>
    </>
  );
}
