import "@/test/no-animations";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render as mount,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TaskActions from "./task-actions";
import TaskDetailsContent from "./task-details-content";
import TaskPropertiesSidebar from "./task-properties-sidebar";
import TaskRelations from "./task-relations";
import TaskSubtasks from "./task-subtasks";

const state = vi.hoisted(() => ({
  canEdit: true,
  relations: [] as object[],
  labels: [] as object[],
  task: {} as Record<string, unknown>,
}));
const passThrough = vi.hoisted(() => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
  useParams: () => ({ organizationSlug: "acme" }),
}));
vi.mock("@/lib/i18n/domain", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/i18n/domain")>()),
  getPriorityLabel: (priority: string) => priority,
}));
vi.mock("@/hooks/use-organization-permission", () => ({
  useOrganizationPermission: () => ({ canManageTasks: () => state.canEdit }),
}));
vi.mock("@/components/providers/auth-provider/hooks/use-auth", () => ({
  default: () => ({ user: { id: "u1" } }),
}));
vi.mock("@/hooks/queries/task/use-get-task", () => ({
  default: () => ({ data: state.task }),
}));
vi.mock("@/hooks/queries/task-relation/use-get-task-relations", () => ({
  default: () => ({ data: state.relations, isFetched: true }),
}));
vi.mock("@/hooks/queries/activity/use-get-activities-by-task-id", () => ({
  // The API sends the newest first.
  default: () => ({
    data: [
      { id: "new", type: "x", userId: "u1", createdAt: "2026-12-02T00:00:00Z" },
      { id: "old", type: "x", userId: "u1", createdAt: "2026-12-01T00:00:00Z" },
    ],
  }),
}));
vi.mock("@/hooks/queries/column/use-get-columns", () => ({
  useGetColumns: () => ({
    data: [
      { id: "c1", slug: "to-do", name: "To Do", isFinal: false },
      { id: "c2", slug: "shipped", name: "Shipped", isFinal: true },
    ],
  }),
}));
vi.mock("@/hooks/queries/label/use-get-labels-by-task", () => ({
  default: () => ({ data: state.labels }),
}));
vi.mock(
  "@/hooks/queries/github-integration/use-get-github-integration",
  () => ({ default: () => ({ data: null }) }),
);
vi.mock(
  "@/hooks/queries/organization-members/use-get-active-organization-members",
  () => ({ useGetActiveOrganizationMembers: () => ({ data: undefined }) }),
);
vi.mock("@/hooks/queries/organization/use-active-organization", () => ({
  default: () => ({ data: { id: "org-1" } }),
}));
vi.mock("@/hooks/queries/board/use-get-boards", () => ({
  default: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/board/use-get-board", () => ({
  default: () => ({ data: { slug: "KFL" } }),
}));
const mutation = vi.hoisted(() => () => ({ mutateAsync: vi.fn() }));
vi.mock("@/hooks/mutations/task/use-delete-task", () => ({
  useDeleteTask: mutation,
}));
vi.mock("@/hooks/mutations/task/use-update-task-status", () => ({
  useUpdateTaskStatus: mutation,
}));
vi.mock("@/hooks/mutations/task-relation/use-create-task-relation", () => ({
  default: mutation,
}));
vi.mock("@/hooks/mutations/task-relation/use-delete-task-relation", () => ({
  default: mutation,
}));
vi.mock("@/components/shared/modals/create-task-modal", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="create-dialog" /> : null,
}));
vi.mock("@/components/activity", () => ({
  default: ({ activity }: { activity: { id: string } }) => (
    <div data-testid="feed">{activity.id}</div>
  ),
}));
vi.mock("@/components/activity/comment-input", () => ({
  default: () => <div data-testid="feed">composer</div>,
}));
vi.mock("@/lib/toast", () => ({ toast: { message: vi.fn() } }));
vi.mock("./task-follow-toggle", () => ({ default: () => null }));
vi.mock("./task-move-popover", () => ({ default: () => null }));
vi.mock("./task-title", () => ({ default: () => null }));
vi.mock("./task-description", () => ({ default: () => null }));
vi.mock("./task-description-history", () => ({ default: () => null }));
vi.mock("./task-resources", () => ({ default: () => null }));
vi.mock("./subtask-row", () => ({
  default: ({ task }: { task: { title: string } }) => <div>{task.title}</div>,
}));
vi.mock("./task-status-popover", () => passThrough);
vi.mock("./task-priority-popover", () => passThrough);
vi.mock("./task-assignee-popover", () => passThrough);
vi.mock("./task-start-date-popover", () => passThrough);
vi.mock("./task-due-date-popover", () => passThrough);
vi.mock("./task-labels-popover", () => passThrough);

const render = (ui: React.ReactElement) => {
  const client = new QueryClient();
  return mount(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
};

const ids = { taskId: "t1", boardId: "b1", organizationId: "org-1" };
const child = {
  id: "r1",
  relationType: "subtask",
  sourceTaskId: "t1",
  targetTaskId: "t2",
  targetTask: { id: "t2", title: "Order the gasket", status: "to-do" },
};

describe("ticket page (KFL-448)", () => {
  beforeEach(() => {
    state.canEdit = true;
    state.relations = [];
    state.labels = [];
    state.task = {
      id: "t1",
      boardId: "b1",
      number: 1,
      status: "to-do",
      priority: "high",
    };
  });
  afterEach(cleanup);

  it("reads the activity from old to new and ends with the comment box", () => {
    render(<TaskDetailsContent {...ids} />);
    expect(
      screen.getAllByTestId("feed").map((entry) => entry.textContent),
    ).toEqual(["old", "new", "composer"]);
  });

  it("shows an empty section as buttons, and only to editors", () => {
    const sections = (
      <>
        <TaskSubtasks {...ids} />
        <TaskRelations {...ids} />
      </>
    );
    render(sections);
    expect(
      screen.getByRole("button", { name: "tasks:relations.title" }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "tasks:subtasks.title" }),
    );
    expect(screen.getByTestId("create-dialog")).toBeInTheDocument();

    cleanup();
    state.canEdit = false;
    render(sections);
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("opens the section as soon as it has its first sub-ticket", () => {
    const { rerender } = render(<TaskSubtasks {...ids} />);
    state.relations = [child];
    rerender(<TaskSubtasks {...ids} />);
    expect(screen.getByText("Order the gasket")).toBeVisible();
    expect(screen.getByText("0/1")).toBeInTheDocument();
  });

  it("opens a collapsed section again when something is added", () => {
    state.relations = [child];
    render(<TaskSubtasks {...ids} />);
    const toggle = screen.getByRole("button", { name: "tasks:subtasks.title" });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByTestId("subtask-create-trigger"));
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  it("copies the ticket link and the branch name", () => {
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(<TaskActions {...ids} />);
    fireEvent.click(
      screen.getByRole("button", { name: "tasks:properties.copyTaskLink" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "tasks:properties.copyTaskBranch" }),
    );
    vi.unstubAllGlobals();
    expect(writeText.mock.calls).toEqual([
      [`${window.location.origin}/dashboard/acme/tickets/KFL-1`],
      ["KFL-1"],
    ]);
  });

  it("offers to add a label only to editors", () => {
    const add = () =>
      screen.queryAllByRole("button", { name: "tasks:properties.labels" });
    render(<TaskPropertiesSidebar {...ids} />);
    expect(add().length).toBeGreaterThan(0);
    cleanup();
    state.canEdit = false;
    render(<TaskPropertiesSidebar {...ids} />);
    expect(add()).toEqual([]);
  });

  it("lists each property once, without a box", () => {
    state.labels = [{ id: "l1", name: "bug", color: "red" }];
    render(<TaskPropertiesSidebar {...ids} />);
    for (const id of ["task-status-trigger", "task-assignee-trigger"]) {
      const trigger = screen.getByTestId(id);
      expect(trigger).not.toHaveClass("border-border");
    }
    expect(screen.getByText("To Do")).toBeInTheDocument();
    expect(screen.getByText("high")).toBeInTheDocument();
    expect(screen.getByText("bug")).toBeInTheDocument();
    expect(screen.getByTestId("task-assignee-unassigned")).toHaveClass(
      "text-warning-foreground",
    );
  });

  it.each([
    ["finished", { status: "shipped" }],
    ["archived", { archivedAt: "2020-01-03T00:00:00Z" }],
    // No such column: the same as before the columns have loaded.
    ["done, columns unknown", { status: "done" }],
  ])("does not call a closed ticket late or ownerless: %s", (_, closed) => {
    state.task = {
      ...state.task,
      ...closed,
      dueDate: "2020-01-02T00:00:00Z",
      updatedAt: "2020-01-01T00:00:00Z",
    };
    render(<TaskPropertiesSidebar {...ids} />);
    expect(screen.getByTestId("task-due-date")).toHaveAttribute(
      "data-due-state",
      "completed",
    );
    expect(screen.getByTestId("task-assignee-unassigned")).toHaveClass(
      "text-muted-foreground",
    );
  });
});
