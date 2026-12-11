import "@/test/no-animations";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Task from "@/types/task";
import BacklogTaskRow from "./backlog-task-row";

const toggleSelection = vi.fn();
const navigate = vi.fn();
vi.mock("@dnd-kit/sortable", () => ({
  useSortable: () => ({
    attributes: {},
    listeners: undefined,
    setNodeRef: vi.fn(),
    transform: null,
    transition: undefined,
    isDragging: false,
  }),
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/task/subtask-of-badge", () => ({
  default: () => null,
}));
vi.mock("@/components/task/task-assignee-avatar", () => ({
  default: () => null,
}));
vi.mock("@/components/task/task-due-date-badge", () => ({
  default: () => null,
}));
vi.mock("@/components/task/task-resource-indicators", () => ({
  default: () => null,
}));
vi.mock("@/components/task/todo-progress-badge", () => ({
  TodoProgressBadge: () => null,
}));
vi.mock("@/components/ui/alert-dialog", () => ({
  AlertDialog: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogClose: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogDescription: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogFooter: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogHeader: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogTitle: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("@/hooks/mutations/task/use-delete-task", () => ({
  useDeleteTask: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@/hooks/queries/organization/use-active-organization", () => ({
  default: () => ({ data: { id: "org-1" } }),
}));
vi.mock("@/lib/navigation-prefetch", () => ({
  intentPrefetchHandlers: () => ({}),
  prefetchTaskNavigation: vi.fn(),
}));
vi.mock("@/lib/toast", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/query-client", () => ({ default: { removeQueries: vi.fn() } }));
vi.mock("@/store/backlog-bulk-selection", () => ({
  default: (selector: (state: object) => unknown) =>
    selector({
      toggleSelection,
      selectedTaskIds: new Set(),
      isSelectMode: true,
      focusedTaskId: null,
    }),
}));
vi.mock("@/store/board", () => ({
  default: (selector: (state: object) => unknown) =>
    selector({ board: { id: "board-1" } }),
}));
const preferences = {
  showAssignees: false,
  showPriority: false,
  showDueDates: false,
  showLabels: false,
  showTaskNumbers: false,
};
vi.mock("@/store/user-preferences", () => ({
  useUserPreferencesStore: (selector: (state: object) => unknown) =>
    selector(preferences),
}));
vi.mock(
  "../kanban-board/task-card-context-menu/task-card-context-menu-content",
  () => ({ default: () => null }),
);
vi.mock("../kanban-board/task-labels", () => ({ default: () => null }));
vi.mock("../ui/context-menu", () => ({
  ContextMenu: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  ContextMenuTrigger: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

const task = {
  id: "task-1",
  title: "Backlog pointer",
  boardId: "board-1",
  externalLinks: [],
} as unknown as Task;

describe("backlog task checkbox", () => {
  beforeEach(() => {
    toggleSelection.mockClear();
    navigate.mockClear();
  });
  afterEach(cleanup);

  // Regression for the wave-3 review F1: Base UI routed the row's selection
  // through a hidden input's second bubbling click, the SDK checkbox
  // preventDefaults its single button click, so the row handler must not own
  // the checkbox click any more.
  it("toggles selection once from the checkbox and never navigates", () => {
    render(<BacklogTaskRow task={task} />);

    const checkbox = screen.getByRole("checkbox", {
      name: `Select ${task.title}`,
    });
    fireEvent.click(checkbox);

    expect(toggleSelection).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
  });
});
