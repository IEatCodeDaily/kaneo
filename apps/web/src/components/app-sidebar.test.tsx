import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("__APP_VERSION__", "0.0.0-test");
let organization = {
  id: "org-1",
  slug: "acme",
  name: "Acme",
  logo: null,
  workEnabled: true,
};
// Mutable so the pinned-entry tests can move the active route.
let pathname = "/dashboard/organization/acme/home";
let search: { team?: string } = {};
let unread = 0;
let loading = false;
const { navigate, drawBoards } = vi.hoisted(() => ({
  navigate: vi.fn(),
  drawBoards: vi.fn(),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) =>
      key === "home:title"
        ? "Home"
        : key === "organization:search.pageTitle"
          ? "Search"
          : key
              .split(".")
              .at(-1)
              ?.replace(/^./, (c) => c.toUpperCase()),
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
  useLocation: () => ({ pathname, search }),
}));
vi.mock("@/hooks/use-remembered-view", () => ({
  useRememberCurrentView: () => undefined,
}));
vi.mock("@/hooks/use-user-websocket", () => ({
  useUserWebSocket: () => undefined,
}));
const shortcutMocks = vi.hoisted(() => ({ register: vi.fn() }));
vi.mock("@/hooks/use-keyboard-shortcuts", () => ({
  useRegisterShortcuts: shortcutMocks.register,
  getModifierKeyText: () => "Ctrl",
}));
vi.mock("@/hooks/queries/organization/use-active-organization", () => ({
  default: () => ({ data: loading ? undefined : organization }),
}));
vi.mock(
  "@/hooks/queries/notification/use-get-unread-notification-count",
  () => ({ default: () => ({ data: { count: unread } }) }),
);
vi.mock("@/components/create-ticket-button", () => ({
  CreateTicketButton: () => <button type="button">Create ticket</button>,
}));
vi.mock("@/components/sidebar/customize-sidebar-dialog", () => ({
  CustomizeSidebarButton: () => <button type="button">Customize</button>,
}));
vi.mock("@/components/nav-main", () => ({
  NavMain: () => <div data-testid="nav-main" />,
}));
vi.mock("@/components/nav-recent", () => ({
  NavRecent: () => <div data-testid="nav-recent" />,
}));
vi.mock("@/components/nav-work", () => ({
  NavWork: ({ workEnabled }: { workEnabled: boolean }) => (
    <div data-testid="nav-work">{String(workEnabled)}</div>
  ),
}));
vi.mock("@/components/nav-teams", () => ({
  NavTeams: () => <div data-testid="nav-teams" />,
}));
vi.mock("@/components/nav-boards", () => ({
  NavBoards: () => {
    drawBoards();
    return <div data-testid="nav-boards" />;
  },
}));
vi.mock("@/components/nav-repos", () => ({
  NavRepos: () => <div data-testid="nav-repos" />,
}));
vi.mock("@/components/nav-tables", () => ({
  NavTables: () => <div data-testid="nav-tables" />,
}));
vi.mock("@/components/nav-dashboards", () => ({
  NavDashboards: () => <div data-testid="nav-dashboards" />,
}));
vi.mock("@/components/search-page/saved-search-panel", () => ({
  SavedSearchPanel: () => <div data-testid="saved-search-panel" />,
}));
vi.mock("@/components/org-team-selector", () => ({
  OrgTeamSelector: (props: { open?: boolean }) => (
    <div data-testid="org-team-selector">
      <button
        type="button"
        data-testid="sidebar-organization-identity"
        aria-expanded={props.open ?? false}
      />
    </div>
  ),
}));
vi.mock("@/components/user-avatar", () => ({
  UserAvatar: () => <div data-testid="user-avatar" />,
}));

vi.mock("@/components/shared/modals/create-organization-modal", () => ({
  default: () => null,
}));
vi.mock("@/components/ui/menu", () => ({
  DropdownMenu: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  DropdownMenuContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("@/components/ui/sidebar", () => ({
  Sidebar: ({
    children,
    rail,
  }: {
    children: React.ReactNode;
    rail?: React.ReactNode;
  }) => (
    <div>
      {rail}
      {children}
    </div>
  ),
  SidebarHeader: ({
    children,
    className,
  }: {
    children: React.ReactNode;
    className?: string;
  }) => <header className={className}>{children}</header>,
  SidebarContent: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
  SidebarFooter: ({ children }: { children: React.ReactNode }) => (
    <footer>{children}</footer>
  ),
  useSidebar: () => ({ toggleSidebar: vi.fn() }),
}));

import { AppSidebar } from "./app-sidebar";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  pathname = "/dashboard/organization/acme/home";
  search = {};
  unread = 0;
  loading = false;
  navigate.mockClear();
  drawBoards.mockClear();
  organization = {
    id: "org-1",
    slug: "acme",
    name: "Acme",
    logo: null,
    workEnabled: true,
  };
});

describe("AppSidebar appbar and panels", () => {
  it("registers W S to open organization switching", () => {
    render(<AppSidebar />);
    const options =
      shortcutMocks.register.mock.calls[
        shortcutMocks.register.mock.calls.length - 1
      ][0];
    expect(options.sequentialShortcuts?.w?.s).toBeTypeOf("function");
    act(() => options.sequentialShortcuts.w.s());
    expect(screen.getByTestId("sidebar-organization-identity")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });
  it("orders the Appbar: org and team, Home, Search, Resources, then account", () => {
    render(<AppSidebar />);
    const appbar = screen.getByRole("navigation", { name: "Appbar" });
    expect(
      [...appbar.querySelectorAll("button, [data-testid='user-avatar']")].map(
        (el) => el.getAttribute("aria-label") ?? el.getAttribute("data-testid"),
      ),
    ).toEqual([
      "sidebar-organization-identity",
      "Home",
      "Search",
      "Resources",
      "Settings",
      "user-avatar",
    ]);
    expect(screen.getByRole("contentinfo")).toContainElement(
      screen.getByRole("button", { name: "Members" }),
    );
  });
  it("titles the panel and keeps ticket creation in its header", () => {
    render(<AppSidebar />);
    const header = screen.getByRole("banner");
    expect(header).toHaveTextContent("Home");
    expect(header).toContainElement(
      screen.getByRole("button", { name: "Create ticket" }),
    );
    // Collapsing is a drag or the shortcut; the header has no button for it.
    expect(header.querySelectorAll("button")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Resources" }));
    expect(header).toHaveTextContent("Resources");
    // Customize is about the Home list only.
    expect(header.querySelectorAll("button")).toHaveLength(1);
  });
  it("opens the search page from the Appbar (Ctrl/Cmd K keeps the palette)", () => {
    render(<AppSidebar />);
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(navigate).toHaveBeenCalledWith({
      to: "/dashboard/organization/acme/search",
    });
  });
  it("shows the Search panel on the search route without storing it", () => {
    pathname = "/dashboard/organization/acme/search";
    render(<AppSidebar />);
    expect(screen.getByTestId("saved-search-panel")).toBeInTheDocument();
    expect(screen.queryByTestId("nav-main")).toBeNull();
    expect(screen.getByRole("banner")).toHaveTextContent("Search");
    expect(screen.getByRole("button", { name: "Search" })).toHaveAttribute(
      "data-active",
      "true",
    );
    // Route-derived only: the stored preference decides after leaving.
    expect(sessionStorage.getItem("kaneo:sidebar-mode:org-1")).toBeNull();
  });
  it("switches panels: Home goes home, Resources only swaps the list", () => {
    render(<AppSidebar />);
    const home = screen.getByRole("button", { name: "Home" });
    const resources = screen.getByRole("button", { name: "Resources" });
    expect(home).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("nav-work")).toBeInTheDocument();

    fireEvent.click(resources);
    expect(resources).toHaveAttribute("aria-pressed", "true");
    expect(home).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("nav-boards")).toBeInTheDocument();
    expect(screen.queryByTestId("nav-main")).toBeNull();
    expect(screen.queryByTestId("nav-work")).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("kaneo:sidebar-mode:org-1")).toBe(
      "resources",
    );

    fireEvent.click(home);
    expect(navigate).toHaveBeenCalledWith({
      to: "/dashboard/organization/acme/home",
    });
    expect(screen.getByTestId("nav-main")).toBeInTheDocument();
  });
  it.each([
    ["/dashboard/organization/acme", "nav-boards"],
    ["/dashboard/organization/acme/repo", "nav-boards"],
    ["/dashboard/organization/acme/table", "nav-boards"],
    ["/dashboard/organization/acme/dashboards", "nav-boards"],
    ["/dashboard/organization/acme/inbox", "nav-main"],
    ["/dashboard/organization/acme/projects/apollo", "nav-main"],
  ])("shows the panel that owns %s", (path, panel) => {
    // The page wins over the last manual pick.
    sessionStorage.setItem(
      "kaneo:sidebar-mode:org-1",
      panel === "nav-main" ? "resources" : "home",
    );
    pathname = path;
    render(<AppSidebar />);
    expect(screen.getByTestId(panel)).toBeInTheDocument();
  });
  it.each([
    "/dashboard/organization/acme/board/kfl/board",
    "/dashboard/organization/acme/repo/core/code",
    "/dashboard/organization/acme/table/people",
    "/dashboard/organization/acme/dashboards/sales",
  ])("keeps the panel %s was opened from", (path) => {
    // Every page mounts its own sidebar, as here.
    render(<AppSidebar />);
    cleanup();
    pathname = path;
    render(<AppSidebar />);
    expect(screen.getByTestId("nav-main")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Resources" }));
    cleanup();
    pathname = path.replace(/[^/]+$/, "other");
    render(<AppSidebar />);
    expect(screen.getByTestId("nav-boards")).toBeInTheDocument();
  });
  it("draws the remembered panel at once, before any effect", () => {
    pathname = "/dashboard/organization/acme/board/kfl/board";
    sessionStorage.setItem("kaneo:sidebar-mode:org-1", "home");
    const html = renderToString(<AppSidebar />);
    expect(html).toContain('data-testid="nav-main"');
    expect(html).not.toContain('data-testid="nav-boards"');
  });
  it("draws no wrong panel while a reload waits for the organization", () => {
    pathname = "/dashboard/organization/acme/board/kfl/board";
    sessionStorage.setItem("kaneo:sidebar-mode:org-1", "home");
    loading = true;
    const { rerender } = render(<AppSidebar />);
    expect(screen.getByRole("heading")).toBeEmptyDOMElement();
    loading = false;
    rerender(<AppSidebar />);
    expect(screen.getByTestId("nav-main")).toBeInTheDocument();
    expect(drawBoards).not.toHaveBeenCalled();
  });
  it("shows Resources for a board opened from a link", () => {
    pathname = "/dashboard/organization/acme/board/kfl/board";
    render(<AppSidebar />);
    expect(screen.getByTestId("nav-boards")).toBeInTheDocument();
  });
  it("keeps Recent at the bottom of Home only", () => {
    render(<AppSidebar />);
    const footer = screen.getByRole("contentinfo");
    expect(footer).toContainElement(screen.getByTestId("nav-recent"));
    fireEvent.click(screen.getByRole("button", { name: "Resources" }));
    expect(screen.queryByTestId("nav-recent")).toBeNull();
  });
  it("stays on Home when a resource list is narrowed to a team", () => {
    pathname = "/dashboard/organization/acme";
    search = { team: "t-1" };
    render(<AppSidebar />);
    expect(screen.getByTestId("nav-teams")).toBeInTheDocument();
    expect(screen.queryByTestId("nav-boards")).toBeNull();
  });
  it("keeps the last panel on pages neither one owns", () => {
    pathname = "/dashboard/acme/tickets/KFL-1";
    sessionStorage.setItem("kaneo:sidebar-mode:org-1", "resources");
    render(<AppSidebar />);
    expect(screen.getByTestId("nav-boards")).toBeInTheDocument();
    expect(screen.queryByTestId("nav-main")).toBeNull();
  });
  it("marks Home while notifications are unread", () => {
    const { rerender } = render(<AppSidebar />);
    expect(screen.queryByTestId("appbar-unread-dot")).toBeNull();
    unread = 3;
    rerender(<AppSidebar />);
    expect(screen.getByRole("button", { name: "Home" })).toContainElement(
      screen.getByTestId("appbar-unread-dot"),
    );
  });
  it("tells the workspace group when the Work feature is off", () => {
    organization = { ...organization, workEnabled: false };
    render(<AppSidebar />);
    expect(screen.getByTestId("nav-main")).toBeInTheDocument();
    expect(screen.getByTestId("nav-work")).toHaveTextContent("false");
    fireEvent.click(screen.getByRole("button", { name: "Resources" }));
    expect(screen.getByTestId("nav-boards")).toBeInTheDocument();
    expect(screen.getByTestId("nav-repos")).toBeInTheDocument();
    expect(screen.getByTestId("nav-tables")).toBeInTheDocument();
  });

  it("renders Settings once as a bottom navigation link", () => {
    render(<AppSidebar />);
    expect(screen.getAllByRole("button", { name: "Settings" })).toHaveLength(1);
  });
  it("uses standard sidebar hover styling for Settings", () => {
    render(<AppSidebar />);
    expect(
      screen.getByRole("button", { name: "Settings" }).className,
    ).toContain("hover:bg-sidebar-accent");
  });
  it("gives the pinned entries the shared active pill", () => {
    render(<AppSidebar />);
    for (const name of ["Members", "Settings"]) {
      const cls = screen.getByRole("button", { name }).className;
      expect(cls).toContain("data-[active=true]:bg-primary-soft");
      expect(cls).toContain("hover:bg-sidebar-accent");
    }
  });
  it("lights the pinned Members entry through the shared active mechanism", () => {
    pathname = "/dashboard/organization/acme/members";
    render(<AppSidebar />);
    expect(screen.getByRole("button", { name: "Members" })).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(screen.getByRole("button", { name: "Settings" })).toHaveAttribute(
      "data-active",
      "false",
    );
  });
  it("lights the pinned Settings entry on the settings section routes", () => {
    pathname = "/dashboard/settings/account/information";
    render(<AppSidebar />);
    expect(screen.getByRole("button", { name: "Settings" })).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(screen.getByRole("button", { name: "Members" })).toHaveAttribute(
      "data-active",
      "false",
    );
  });
  it("keeps the pinned entries dark away from their routes", () => {
    render(<AppSidebar />);
    for (const name of ["Members", "Settings"]) {
      expect(screen.getByRole("button", { name })).toHaveAttribute(
        "data-active",
        "false",
      );
    }
  });
  /**
   * better-accessibility: the row was a raw <button>, so it never picked up
   * the sidebar focus-visible ring and keyboard users fell back to the
   * browser outline (auto 1px @ 50% alpha) — invisible on the #0a0a0b rail.
   */
  it("gives the Settings link a visible keyboard focus ring", () => {
    render(<AppSidebar />);
    const cls = screen.getByRole("button", { name: "Settings" }).className;
    expect(cls).toContain("focus-visible:ring-2");
    expect(cls).toContain("ring-sidebar-ring");
  });
});
