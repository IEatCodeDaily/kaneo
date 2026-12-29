import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  teams: [] as { id: string; name: string }[],
  reposEnabled: true,
  isAdmin: false,
  location: { pathname: "/", search: {} as { team?: string } },
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    search,
    ...props
  }: React.ComponentProps<"a"> & {
    to: string;
    params: Record<string, string>;
    search?: { team?: string };
  }) => (
    <a
      {...props}
      href={`${to.replace(/\$(\w+)/g, (_, key) => params[key])}${search?.team ? `?team=${search.team}` : ""}`}
    />
  ),
  useLocation: () => state.location,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { name?: string; team?: string }) =>
      values?.team ? `${values.name} in ${values.team}` : key.split(".").at(-1),
  }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/hooks/queries/organization/use-active-organization", () => ({
  default: () => ({
    data: { id: "org-1", slug: "acme", reposEnabled: state.reposEnabled },
  }),
}));
vi.mock("@/hooks/queries/organization/use-my-teams", () => ({
  useMyTeams: () => ({ data: state.teams }),
}));
const lists = vi.hoisted(() => ({
  boards: vi.fn((_: { teamId?: string }) => ({
    data: [{ id: "b-1", slug: "pilot", name: "Pilot line" }] as unknown[],
    status: "success",
  })),
  repos: vi.fn((_: { teamId?: string }) => ({
    data: [{ id: "r-1", slug: "core", name: "core", owner: "acme" }],
    status: "success",
  })),
}));
vi.mock("@/hooks/queries/board/use-get-boards", () => ({
  default: lists.boards,
}));
vi.mock("@/hooks/queries/repo/use-get-repos", () => ({ default: lists.repos }));
vi.mock("@/hooks/use-remembered-view", () => ({
  useTargetBoardView: () => "board",
  useTargetRepoView: () => "code",
}));
vi.mock("@/components/repo/repo-avatar", () => ({ default: () => null }));
const layoutState = vi.hoisted(() => ({
  layouts: undefined as
    | {
        me: Array<{ key: string; hidden: boolean }> | null;
        teams: Record<string, Array<{ key: string; hidden: boolean }>>;
      }
    | undefined,
}));
vi.mock("@/components/sidebar/use-nav-layout", () => ({
  useNavLayouts: () => ({ data: layoutState.layouts }),
  useSaveNavLayout: () => ({ mutate: vi.fn(), isError: false }),
}));
vi.mock("@/components/avatar/default-avatar", () => ({
  DefaultAvatar: () => null,
}));
vi.mock("@/hooks/use-organization-permission", () => ({
  useOrganizationPermission: () => ({ isAdmin: state.isAdmin }),
}));

import { SidebarProvider } from "@/components/ui/sidebar";
import { useUserPreferencesStore } from "@/store/user-preferences";
import { NavTeams } from "./nav-teams";

const show = (workEnabled = true) =>
  render(
    <SidebarProvider>
      <NavTeams workEnabled={workEnabled} />
    </SidebarProvider>,
  );
const links = () =>
  screen.queryAllByRole("link").map((link) => link.getAttribute("href"));

beforeEach(() => {
  state.teams = [
    { id: "t-1", name: "Firmware" },
    { id: "t-2", name: "Platform" },
  ];
  state.reposEnabled = true;
  state.isAdmin = false;
  layoutState.layouts = undefined;
  state.location = {
    pathname: "/dashboard/organization/acme/home",
    search: {},
  };
});
afterEach(() => {
  cleanup();
  useUserPreferencesStore.setState({ closedNavSections: [] });
  vi.clearAllMocks();
  lists.boards.mockReset(); // back to the board above
});

describe("NavTeams", () => {
  it("links each team to its own tickets, projects, boards and repos", () => {
    show();
    expect(links().slice(0, 4)).toEqual([
      "/dashboard/organization/acme/my-tasks?team=t-1",
      "/dashboard/organization/acme/projects?team=t-1",
      "/dashboard/organization/acme?team=t-1",
      "/dashboard/organization/acme/repo?team=t-1",
    ]);
    expect(links()).toHaveLength(8);
  });
  it("closes one team without touching the other, and remembers it", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /^Firmware/ }));
    expect(links()).toHaveLength(4);
    cleanup();
    show();
    expect(screen.getByRole("button", { name: /^Firmware/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(links().every((href) => href?.endsWith("team=t-2"))).toBe(true);
  });
  it("opens a team's boards and repos in place", () => {
    show();
    // Each list is a request with every ticket in it, so not before it is open.
    expect(lists.boards).not.toHaveBeenCalled();
    const boards = screen.getByRole("button", { name: "boards in Firmware" });
    const repos = screen.getByRole("button", { name: "repos in Firmware" });
    expect(boards).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(boards);
    fireEvent.click(repos);
    expect(boards).toHaveAttribute("aria-expanded", "true");
    expect(lists.boards.mock.lastCall?.[0].teamId).toBe("t-1");
    expect(lists.repos.mock.lastCall?.[0].teamId).toBe("t-1");
    expect(screen.getByRole("link", { name: "Pilot line" })).toHaveAttribute(
      "href",
      "/dashboard/organization/acme/board/pilot/board",
    );
    expect(screen.getByRole("link", { name: "core" })).toHaveAttribute(
      "href",
      "/dashboard/organization/acme/repo/core/code",
    );
  });
  it("lights the open board, and says when a team has none", () => {
    state.location = {
      pathname: "/dashboard/organization/acme/board/pilot/backlog",
      search: {},
    };
    show();
    fireEvent.click(screen.getByRole("button", { name: "boards in Firmware" }));
    expect(screen.getByRole("link", { name: "Pilot line" })).toHaveAttribute(
      "data-active",
      "true",
    );
    cleanup();
    lists.boards.mockReturnValue({ data: [], status: "success" });
    show();
    expect(screen.queryByRole("link", { name: "Pilot line" })).toBeNull();
    expect(screen.getByText("emptyTitle")).toBeInTheDocument();
  });
  it.each([
    ["pending", "status", "listLoading"],
    ["error", "alert", "listFailed"],
  ])("says so while a list is %s", (status, role, text) => {
    lists.boards.mockReturnValue({ data: [], status });
    show();
    fireEvent.click(screen.getByRole("button", { name: "boards in Firmware" }));
    expect(screen.getByRole(role)).toHaveTextContent(text);
  });
  it("lights only the open team's page", () => {
    state.location = {
      pathname: "/dashboard/organization/acme/projects",
      search: { team: "t-2" },
    };
    show();
    expect(
      screen
        .getAllByRole("link")
        .filter((link) => link.dataset.active === "true")
        .map((link) => link.getAttribute("href")),
    ).toEqual(["/dashboard/organization/acme/projects?team=t-2"]);
  });
  it("leaves out pages the organization has turned off", () => {
    state.reposEnabled = false;
    show(false);
    expect(links()).toHaveLength(4);
    expect(links().some((href) => /projects|repo/.test(href ?? ""))).toBe(
      false,
    );
  });
  it("shows nothing to someone who is in no team", () => {
    state.teams = [];
    show();
    expect(screen.queryByText("yourTeams")).toBeNull();
  });
  it("offers admins the team's Customize dialog from its menu", async () => {
    state.isAdmin = true;
    show();
    const menus = screen.getAllByRole("button", { name: "teamMenu" });
    expect(menus).toHaveLength(2);
    fireEvent.click(menus[0]);
    fireEvent.click(await screen.findByText("customizeTeamPages"));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("customizeTeamPages");
    expect(dialog).toHaveTextContent("resetToDefault");
  });
  it("hides the team menu from non-admins", () => {
    show();
    expect(screen.queryByRole("button", { name: "teamMenu" })).toBeNull();
  });
  it("orders and hides a team's pages by its saved layout", () => {
    layoutState.layouts = {
      me: null,
      teams: {
        "t-1": [
          { key: "repos", hidden: false },
          { key: "tickets", hidden: false },
          { key: "projects", hidden: true },
        ],
      },
    };
    show();
    expect(links().slice(0, 3)).toEqual([
      "/dashboard/organization/acme/repo?team=t-1",
      "/dashboard/organization/acme/my-tasks?team=t-1",
      "/dashboard/organization/acme?team=t-1",
    ]);
    // The second team keeps the default pages.
    expect(
      links()
        .slice(4, 8)
        .some((href) => /projects/.test(href ?? "")),
    ).toBe(true);
  });
});
