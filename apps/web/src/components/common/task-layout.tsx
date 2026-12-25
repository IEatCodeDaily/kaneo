import { useNavigate } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import TaskCrumbSelect from "@/components/common/header/task-crumb-select";
import Layout from "@/components/common/layout";
import useGetBoard from "@/hooks/queries/board/use-get-board";
import useGetTask from "@/hooks/queries/task/use-get-task";
import { useBoardWebSocket } from "@/hooks/use-board-websocket";

type TaskLayoutProps = {
  taskId: string;
  boardId: string;
  organizationId: string;
  headerActions?: ReactNode;
  children: ReactNode;
  rightSidebar?: ReactNode;
};

export default function TaskLayout({
  taskId,
  boardId,
  organizationId,
  headerActions,
  children,
  rightSidebar,
}: TaskLayoutProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: board } = useGetBoard({ id: boardId, organizationId });
  const { data: task } = useGetTask(taskId);

  useBoardWebSocket(boardId);

  const taskLabel =
    board?.slug && task?.number != null
      ? `${board.slug}-${task.number}`
      : t("tasks:common.selectTask");

  const handleTaskSwitch = (nextTaskId: string) => {
    navigate({
      to: "/dashboard/organization/$organizationSlug/board/$boardSlug/task/$taskId",
      params: {
        organizationSlug: organizationId,
        boardSlug: boardId,
        taskId: nextTaskId,
      },
    });
  };

  return (
    <Layout className="flex flex-col lg:flex-row">
      <div className="flex min-h-0 flex-1 flex-col">
        <Layout.Header>
          <div className="flex w-full min-w-0 items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex min-w-0 items-center gap-1">
                <button
                  type="button"
                  data-slot="ticket-board"
                  onClick={() =>
                    navigate({
                      to: "/dashboard/organization/$organizationSlug/board/$boardSlug/board",
                      params: {
                        organizationSlug: organizationId,
                        boardSlug: boardId,
                      },
                    })
                  }
                  className="min-w-0 max-w-40 shrink-99 truncate text-left text-muted-foreground text-xs hover:text-foreground"
                >
                  {board?.name || t("navigation:sidebar.boards")}
                </button>
                <ChevronRight
                  aria-hidden="true"
                  className="size-3 shrink-0 text-muted-foreground"
                />
                <TaskCrumbSelect
                  boardId={boardId}
                  taskId={taskId}
                  taskLabel={taskLabel}
                  onSelectTask={handleTaskSwitch}
                />
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {/*
                #146 / #91: board access avatars moved to the BOARD topbar.
                They describe who can see the board, so repeating them on every
                ticket header was duplicated, misplaced information.
              */}
              {headerActions}
            </div>
          </div>
        </Layout.Header>

        <Layout.Content>
          <div className="flex h-full min-h-0 flex-col overflow-hidden lg:flex-row">
            <div className="order-2 min-h-0 flex-1 overflow-y-auto overscroll-contain lg:order-1">
              {children}
            </div>
            <div className="order-1 border-b border-border lg:hidden">
              {rightSidebar}
            </div>
          </div>
        </Layout.Content>
      </div>
      <div className="hidden w-62 shrink-0 overflow-y-auto border-l border-border lg:block">
        {rightSidebar}
      </div>
    </Layout>
  );
}
