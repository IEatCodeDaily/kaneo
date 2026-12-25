import "@/test/no-animations";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import useTaskDraftStore, { type TaskDraft } from "@/store/task-draft";
import CreateTaskModal from "./create-task-modal";

const createTask = vi.hoisted(() => vi.fn());
const mutation = vi.hoisted(() => () => ({ mutateAsync: vi.fn() }));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useLocation: () => ({ pathname: "/dashboard/organization/acme/my-tasks" }),
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: { organization: { listTeams: async () => ({ data: [] }) } },
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/task/task-description-editor", () => ({
  default: () => null,
}));
vi.mock("@/components/task/task-template-menu", () => ({
  default: () => null,
}));
vi.mock("@/components/task/create-task-topbar", () => ({
  default: () => null,
}));
vi.mock("@/components/principal-picker-list", () => ({ default: () => null }));
vi.mock("@/components/task/task-status-popover", () => ({
  default: ({ onChange }: { onChange: (status: string) => void }) => (
    <button type="button" onClick={() => onChange("qa")}>
      pick qa
    </button>
  ),
}));
vi.mock("@/hooks/use-organization-permission", () => ({
  useOrganizationPermission: () => ({
    canCreateTasks: () => true,
    canManageLabels: () => true,
  }),
}));
vi.mock("@/hooks/queries/organization/use-active-organization", () => ({
  default: () => ({ data: { id: "org-1" } }),
}));
vi.mock(
  "@/hooks/queries/organization-members/use-get-active-organization-members",
  () => ({ useGetActiveOrganizationMembers: () => ({ data: undefined }) }),
);
vi.mock(
  "@/hooks/queries/organization-members/use-get-organization-principals",
  () => ({ useGetOrganizationPrincipals: () => ({ data: undefined }) }),
);
vi.mock("@/hooks/queries/label/use-get-labels-by-organization", () => ({
  default: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/board/use-get-boards", () => {
  const data = [
    { id: "b1", name: "Board one", slug: "ONE" },
    { id: "b2", name: "Board two", slug: "TWO" },
  ];
  return { default: () => ({ data }) };
});
vi.mock("@/hooks/queries/column/use-get-columns", () => {
  const todo = {
    id: "c1",
    slug: "to-do",
    name: "To Do",
    statusType: "unstarted",
  };
  const qa = { id: "c2", slug: "qa", name: "QA", statusType: "started" };
  const columns: Record<string, object[]> = { b1: [todo, qa], b2: [todo] };
  return { useGetColumns: (boardId: string) => ({ data: columns[boardId] }) };
});
vi.mock("@/hooks/mutations/task/use-create-task", () => ({
  default: () => ({ mutateAsync: createTask }),
}));
vi.mock("@/hooks/mutations/task/use-update-task", () => ({
  useUpdateTask: mutation,
}));
vi.mock("@/hooks/mutations/task/use-delete-task", () => ({
  useDeleteTask: mutation,
}));
vi.mock("@/hooks/mutations/label/use-create-label", () => ({
  default: mutation,
}));
vi.mock("@/hooks/mutations/milestone/use-assign-milestone-to-task", () => ({
  default: mutation,
}));
vi.mock("@/hooks/mutations/task-relation/use-create-task-relation", () => ({
  default: mutation,
}));

const draft = (over: Partial<TaskDraft>): TaskDraft => ({
  title: "",
  description: "",
  priority: "no-priority",
  assigneeId: "",
  startDate: null,
  dueDate: null,
  labels: [],
  draftTask: null,
  savedAt: 0,
  ...over,
});
const openIn = (status: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CreateTaskModal open onClose={vi.fn()} status={status} />
    </QueryClientProvider>,
  );
const title = () =>
  screen.getByPlaceholderText("common:modals.createTask.taskTitlePlaceholder");
const boardPicker = () =>
  screen.getByRole("button", {
    name: "settings:boardSwitcher.selectBoard",
    hidden: true,
  });
const pickBoard = async (name: string) => {
  fireEvent.click(boardPicker());
  fireEvent.click(await screen.findByText(name));
  expect(boardPicker()).toHaveTextContent(name);
};
const create = async () => {
  createTask.mockClear();
  fireEvent.click(screen.getByText("common:modals.createTask.createButton"));
  await waitFor(() => expect(createTask).toHaveBeenCalled());
  return createTask.mock.calls[0]?.[0];
};

describe("create ticket without a board (KFL-448)", () => {
  beforeEach(() => {
    createTask.mockResolvedValue({ id: "t1", title: "Pump", boardId: "b1" });
    useTaskDraftStore.setState({ drafts: {} });
  });
  afterEach(cleanup);

  it("keeps the typed text when the picked board has a draft of its own", async () => {
    useTaskDraftStore.setState({
      drafts: { "b1:to-do": draft({ title: "Another ticket" }) },
    });
    openIn("to-do");
    fireEvent.change(title(), { target: { value: "Pump noise" } });
    await pickBoard("Board one");
    expect(title()).toHaveValue("Pump noise");
  });

  it("does not bring a created ticket back as a draft", async () => {
    const first = openIn("to-do");
    fireEvent.change(title(), { target: { value: "Pump noise" } });
    fireEvent.click(screen.getByText("common:actions.cancel"));
    first.unmount();

    openIn("to-do");
    expect(title()).toHaveValue("Pump noise");
    await pickBoard("Board one");
    await create();
    await waitFor(() =>
      expect(useTaskDraftStore.getState().drafts).toEqual({}),
    );
  });

  it("returns to the board that holds a draft's uploaded images", () => {
    useTaskDraftStore.setState({
      drafts: {
        "no-board:to-do": draft({
          title: "With a picture",
          draftTask: { id: "t9", boardId: "b2" },
        }),
      },
    });
    openIn("to-do");
    expect(boardPicker()).toHaveTextContent("Board two");
  });

  it("uses the asked status, or the board's default when it has no such status", async () => {
    openIn("qa");
    fireEvent.change(title(), { target: { value: "Pump noise" } });
    await pickBoard("Board one");
    expect(await create()).toMatchObject({ boardId: "b1", status: "qa" });
    cleanup();

    openIn("qa");
    fireEvent.change(title(), { target: { value: "Pump noise" } });
    await pickBoard("Board two");
    expect(await create()).toMatchObject({ boardId: "b2", status: "to-do" });
  });

  it("drops a status picked by hand when the board changes", async () => {
    openIn("to-do");
    fireEvent.change(title(), { target: { value: "Pump noise" } });
    await pickBoard("Board one");
    fireEvent.click(screen.getByText("pick qa"));
    await pickBoard("Board two");
    expect(await create()).toMatchObject({ boardId: "b2", status: "to-do" });
  });
});
