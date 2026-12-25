import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import useBoardStore from "@/store/board";
import { useUserPreferencesStore } from "@/store/user-preferences";
import type { BoardWithTasks } from "@/types/board";
import { MyTasksComponent } from "./my-tasks";

const route = vi.hoisted(() => ({
  search: {} as { taskId?: string; boardId?: string; team?: string },
  links: [] as { to?: string; search?: unknown }[],
}));

const query = vi.hoisted(() => ({ includeCompleted: false }));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/common/organization-layout", () => ({
  default: ({
    children,
    headerNavigation,
    headerActions,
  }: Record<string, React.ReactNode>) => (
    <>
      <header>
        {headerNavigation}
        {headerActions}
      </header>
      {children}
    </>
  ),
}));
vi.mock("@/hooks/use-organization-permission", () => ({
  useOrganizationPermission: () => ({ canCreateTasks: () => true }),
}));
vi.mock("@/components/shared/modals/create-task-modal", () => ({
  default: ({ status }: { status?: string }) => (
    <div data-testid="create-ticket">{status}</div>
  ),
}));
vi.mock("@/lib/i18n/domain", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/i18n/domain")>()),
  getPriorityLabel: (priority: string) => priority,
}));
vi.mock("@/components/common/layout", () => ({
  default: {
    Toolbar: ({ children }: { children: React.ReactNode }) => (
      <div>{children}</div>
    ),
  },
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/components/task/task-details-sheet", () => ({
  default: ({ taskId }: { taskId: string }) => (
    <div data-testid="ticket-drawer">{taskId}</div>
  ),
}));
vi.mock("@/components/providers/auth-provider/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: "user-1" } }),
}));
vi.mock(
  "@/hooks/queries/organization-members/use-get-active-organization-members",
  () => ({
    useGetActiveOrganizationMembers: () => ({ data: { members: [] } }),
  }),
);
vi.mock("@/hooks/queries/label/use-get-labels-by-organization", () => ({
  default: () => ({ data: [] }),
}));
// The shared board filter menu is covered by its own tests.
vi.mock("@/components/board/board-toolbar", () => ({
  default: () => <div data-testid="ticket-filter" />,
}));
vi.mock("@/hooks/queries/task/use-infinite-my-tasks", () => ({
  default: (params: { includeCompleted: boolean }) => ({
    ...Object.assign(query, params),
    data: {
      pages: [
        [
          {
            id: "task-1",
            title: "Ticket one",
            number: 1,
            boardId: "board-1",
            boardName: "Board one",
            boardSlug: "ONE",
            status: "in-progress",
            columnName: "In Progress",
            priority: "high",
            dueDate: "2020-01-02T00:00:00.000Z",
            assigneeId: null,
            labels: [{ id: "label-1", name: "bug", color: "red" }],
            flagged: false,
          },
          {
            id: "task-2",
            title: "Flagged ticket",
            number: 2,
            boardId: "board-1",
            boardName: "Board one",
            status: "shipped",
            columnName: "Shipped",
            isFinal: true,
            teamId: "team-1",
            teamAssigneeName: "Platform",
            flagged: true,
            flagName: "Blocked",
            flagColor: "#ef4444",
            flagIcon: "ban",
          },
          {
            id: "task-3",
            title: "Archived board ticket",
            number: 3,
            boardId: "board-2",
            boardName: "Board two",
            boardArchivedAt: "2026-08-01T00:00:00.000Z",
            status: "shipped",
            columnName: "Shipped",
            isFinal: true,
            flagged: false,
          },
        ],
      ],
    },
    isLoading: false,
    isFetching: false,
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
  }),
}));

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    useParams: () => ({ organizationSlug: "org-1" }),
    useNavigate: () => vi.fn(),
    createFileRoute: () => (options: object) => ({
      ...options,
      fullPath: "/dashboard/organization/$organizationSlug/my-tasks",
      useParams: () => ({ organizationSlug: "org-1" }),
      useSearch: () => route.search,
    }),
    Link: ({
      children,
      to,
      search,
    }: {
      children: React.ReactNode;
      to?: string;
      search?: unknown;
    }) => {
      route.links.push({ to, search });
      return <a href="/">{children}</a>;
    },
  };
});

describe("My Tickets board groups", () => {
  afterEach(() => {
    cleanup();
    useUserPreferencesStore.setState({ ticketDisplay: {}, showLabels: true });
    useBoardStore.setState({ board: undefined });
    route.search = {};
    route.links = [];
  });

  it("opens a ticket in the drawer on My Tickets instead of the board", () => {
    render(<MyTasksComponent />);
    expect(route.links).toContainEqual({
      to: ".",
      search: { taskId: "task-1", boardId: "board-1" },
    });
    expect(route.links.some((link) => link.to?.includes("/board"))).toBe(false);
    expect(screen.queryByTestId("ticket-drawer")).toBeNull();
    cleanup();
    route.search = { taskId: "task-1", boardId: "board-1" };
    render(<MyTasksComponent />);
    expect(screen.getByTestId("ticket-drawer")).toHaveTextContent("task-1");
  });

  it("shows one team's tickets, and its links stay on that team", () => {
    route.search = { team: "team-1" };
    render(<MyTasksComponent />);
    expect(screen.getByText("Flagged ticket")).toBeInTheDocument();
    expect(screen.queryByText("Ticket one")).toBeNull();
    expect(screen.queryByText("myTasks:relation.assigned")).toBeNull();
    expect(route.links).toContainEqual({
      to: ".",
      search: { taskId: "task-2", boardId: "board-1", team: "team-1" },
    });
  });

  it("collapses and expands a board", () => {
    render(<MyTasksComponent />);
    fireEvent.click(
      screen.getByRole("button", { name: "tasks:display.label" }),
    );
    fireEvent.click(
      screen.getByRole("menuitem", { name: "tasks:groupBy.label" }),
    );
    fireEvent.click(
      screen.getByRole("menuitemradio", { name: "myTasks:groupBoard" }),
    );
    const board = screen.getByRole("button", { name: /Board one/ });
    expect(board).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Ticket one")).toBeInTheDocument();

    fireEvent.click(board);
    expect(board).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Ticket one")).not.toBeInTheDocument();

    fireEvent.click(board);
    expect(screen.getByText("Ticket one")).toBeInTheDocument();
  });

  it("filters to flagged tickets and names the flag", () => {
    render(<MyTasksComponent />);
    // Both tickets visible initially.
    expect(screen.getByText("Ticket one")).toBeInTheDocument();
    expect(screen.getByText("Flagged ticket")).toBeInTheDocument();
    // The icon is named after the flag type, not a generic "Flagged".
    expect(screen.getByRole("img", { name: "Blocked" })).toBeInTheDocument();

    // Toggle the Flagged filter (toolbar button uses the myTasks:flagged key).
    fireEvent.click(screen.getByText("myTasks:flagged"));
    expect(screen.queryByText("Ticket one")).not.toBeInTheDocument();
    expect(screen.getByText("Flagged ticket")).toBeInTheDocument();
  });

  /*
    KFL-190: My Tickets is the cross-board surface, so it is the one place a
    row's board context is not implied by the page. Tickets on an archived
    board get the same layered Archive glyph the list view and detail sidebar
    use, so archival reads identically everywhere.
  */
  it("marks tickets whose board is archived and leaves the rest unmarked", () => {
    render(<MyTasksComponent />);

    const archived = screen.getByTestId("my-task-board-archived");
    expect(archived).toBeInTheDocument();
    expect(screen.getAllByTestId("my-task-board-archived")).toHaveLength(1);

    // The glyph is layered over the row's own status slot, not a separate cell.
    const statusSlots = screen.getAllByTestId("my-task-status-icon");
    expect(statusSlots).toHaveLength(3);
    expect(statusSlots[2]).toContainElement(archived);
    expect(statusSlots[2]).toHaveAttribute(
      "title",
      expect.stringContaining("myTasks:boardArchived"),
    );
  });

  // KFL-448: the same parts as a board card, on one line, with no boxes.
  it("draws a ticket's facts with the shared parts", () => {
    render(<MyTasksComponent />);
    const line = (title: string) =>
      within(screen.getByText(title).closest("li") as HTMLElement);
    const first = line("Ticket one");
    expect(first.getByRole("img", { name: /^high$/i })).toBeInTheDocument();
    expect(first.getByRole("img", { name: "In Progress" })).toBeInTheDocument();
    expect(first.getByText("ONE-1")).toBeInTheDocument();
    expect(first.getByText("bug").closest(".border")).toBeNull();
    expect(first.getByTestId("task-due-date")).toHaveAttribute(
      "data-due-state",
      "overdue",
    );
    expect(
      line("Flagged ticket").getByTestId("task-assignee-team"),
    ).toHaveTextContent("Platform");
  });

  it("warns about a missing owner from the ticket's own status, not the last board's", () => {
    // Another board, still in the store, calls both statuses the other way.
    useBoardStore.setState({
      board: {
        columns: [
          { slug: "in-progress", isFinal: true },
          { slug: "shipped", isFinal: false },
        ],
      } as unknown as BoardWithTasks,
    });
    render(<MyTasksComponent />);
    const [open, closed] = screen.getAllByTestId("task-assignee-unassigned");
    expect(open).toHaveClass("text-warning-foreground");
    expect(closed).not.toHaveClass("text-warning-foreground");
  });

  it("heads each group with its count and share, and creates in that status", async () => {
    render(<MyTasksComponent />);
    const group = screen.getByRole("button", { name: /^Shipped/ });
    expect(group).toHaveTextContent("2");
    expect(group).toHaveTextContent("67%");
    expect(screen.queryByText("myTasks:statusOfShown")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "tasks:kanban.addTask: Shipped" }),
    );
    expect(await screen.findByTestId("create-ticket")).toHaveTextContent(
      "shipped",
    );
  });

  it("offers + only where the new ticket would show up", () => {
    const add = () =>
      screen.queryAllByRole("button", { name: /^tasks:kanban.addTask/ }).length;
    render(<MyTasksComponent />);
    expect(add()).toBe(2);
    fireEvent.click(screen.getByText("myTasks:relation.assigned"));
    expect(add()).toBe(0);
    fireEvent.click(screen.getByText("myTasks:relation.created"));
    expect(add()).toBe(2);
    cleanup();
    route.search = { team: "team-1" };
    render(<MyTasksComponent />);
    expect(add()).toBe(0);
  });

  it("keeps completed tickets and the shown fields in the Display menu", () => {
    render(<MyTasksComponent />);
    expect(screen.queryByText("myTasks:includeCompleted")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "tasks:display.label" }),
    );
    const completed = screen.getByRole("menuitemcheckbox", {
      name: "myTasks:includeCompleted",
    });
    expect(completed).toHaveAttribute("aria-checked", "false");
    fireEvent.click(completed);
    expect(query.includeCompleted).toBe(true);
    fireEvent.click(
      screen.getByRole("menuitemcheckbox", { name: "tasks:display.labels" }),
    );
    expect(screen.queryByText("bug")).toBeNull();
  });
});
