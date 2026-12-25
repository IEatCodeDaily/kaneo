import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Task from "@/types/task";
import { TaskCardContent } from "./task-card";

// This repo does not install Testing Library's automatic DOM cleanup.
afterEach(cleanup);

const navigate = vi.fn();
let showTaskNumbers = false;
let showPriority = false;

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/flag/task-flag-badges", () => ({ default: () => null }));

vi.mock("@/components/task/subtask-of-badge", () => ({ default: () => null }));
vi.mock("@/components/task/task-due-date-badge", () => ({
  default: () => null,
}));
vi.mock("@/hooks/mutations/task/use-delete-task", () => ({
  useDeleteTask: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@/hooks/queries/organization/use-active-organization", () => ({
  default: () => ({ data: { id: "org-1" } }),
}));
vi.mock("@/store/board", () => ({
  default: (selector: (state: object) => unknown) =>
    selector({ board: { id: "board-1", slug: "KAN" } }),
}));
vi.mock("@/store/bulk-selection", () => ({
  default: (selector: (state: object) => unknown) =>
    selector({
      toggleSelection: vi.fn(),
      selectedTaskIds: new Set(),
      focusedTaskId: null,
    }),
}));
vi.mock("@/store/user-preferences", () => ({
  useUserPreferencesStore: (selector: (state: object) => unknown) =>
    selector({
      showAssignees: false,
      showPriority,
      showDueDates: false,
      showLabels: false,
      showTaskNumbers,
    }),
}));
vi.mock("./task-card-context-menu/task-card-context-menu-content", () => ({
  default: () => (
    <button type="button" role="menuitem">
      Copy task link
    </button>
  ),
}));
vi.mock("./task-labels", () => ({ default: () => null }));
// Translations are not loaded here, so the real label would be undefined.
vi.mock("@/lib/i18n/domain", async (original) => ({
  ...(await original<typeof import("@/lib/i18n/domain")>()),
  getPriorityLabel: (priority: string) => `Priority ${priority}`,
}));

const task = {
  id: "task-1",
  title: "Context menu task",
  boardId: "board-1",
  number: 253,
  status: "todo",
  priority: "medium",
  externalLinks: [],
} as unknown as Task;

describe("TaskCardContent", () => {
  beforeEach(() => {
    navigate.mockClear();
    showTaskNumbers = false;
    showPriority = false;
    window.history.replaceState({}, "", "/dashboard");
  });

  it("shows the milestone beside the ticket id", () => {
    showTaskNumbers = true;
    render(
      <TaskCardContent
        task={{ ...task, milestoneId: "m1", milestoneName: "August launch" }}
        isDragging={false}
      />,
    );

    const milestone = screen.getByTestId("task-card-milestone");
    expect(milestone).toHaveTextContent("August launch");
    expect(milestone.parentElement).toHaveTextContent("KAN-253");
  });

  it("leads with the priority, then the ticket id, on one line", () => {
    showTaskNumbers = true;
    showPriority = true;
    render(<TaskCardContent task={task} isDragging={false} />);

    const priority = screen.getByTestId("task-card-priority");
    const id = screen.getByText("KAN-253");
    expect(priority.parentElement).toBe(id.parentElement);
    expect(
      priority.compareDocumentPosition(id) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(priority).toHaveAccessibleName("Priority medium");
  });

  it("shows a linked pull request once", () => {
    render(
      <TaskCardContent
        task={
          {
            ...task,
            externalLinks: [
              {
                id: "pr-1",
                resourceType: "pull_request",
                externalId: "41",
                title: "Fix the pump",
                url: "https://github.com/acme/app/pull/41",
                metadata: {},
              },
            ],
            // The same pull request, also known through the linked repository.
            repoLinks: [
              {
                id: "rl-1",
                itemType: "pull-requests",
                number: 41,
                title: "Fix the pump",
                url: "https://github.com/acme/app/pull/41",
                syncEnabled: true,
              },
            ],
          } as unknown as Task
        }
        isDragging={false}
      />,
    );
    expect(screen.getAllByText(/#41/)).toHaveLength(1);
  });

  it("lists several pull requests on tap, without opening the ticket", () => {
    const pr = (id: string) => ({
      id,
      resourceType: "pull_request",
      externalId: id,
      title: `Change ${id}`,
      url: `https://github.com/acme/app/pull/${id}`,
      metadata: {},
    });
    render(
      <TaskCardContent
        task={{ ...task, externalLinks: [pr("41"), pr("42")] } as Task}
        isDragging={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "tasks:pr.count" }));
    expect(screen.getByText("Change 41")).toBeInTheDocument();
    expect(screen.getByText("Change 42")).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("opens the existing task actions on right click without changing left click", async () => {
    render(<TaskCardContent task={task} isDragging={false} />);

    const card = screen.getByText(task.title).closest("div.group");
    expect(card).not.toBeNull();

    fireEvent.contextMenu(card as HTMLElement);
    expect(
      await screen.findByRole("menuitem", { name: "Copy task link" }),
    ).toBeVisible();
    expect(navigate).not.toHaveBeenCalled();

    fireEvent.click(card as HTMLElement);
    expect(navigate).toHaveBeenCalledWith({
      to: ".",
      search: { taskId: task.id },
    });
  });
});
