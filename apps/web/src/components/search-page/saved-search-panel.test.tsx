import "@/test/no-animations";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import type { SavedSearch } from "@/fetchers/search/search-page";

const { navigate, deleteSpy } = vi.hoisted(() => ({
  navigate: vi.fn(),
  deleteSpy: vi.fn(),
}));

let searches: SavedSearch[] = [];
let locationSearch: Record<string, unknown> = {};

vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: () => {} },
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options?.name ? `${key}:${options.name}` : key,
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
  useLocation: () => ({ search: locationSearch }),
}));
vi.mock("@/lib/toast", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));
vi.mock("@/hooks/queries/organization/use-active-organization", () => ({
  default: () => ({
    data: { id: "org-1", slug: "acme", name: "Acme" },
  }),
}));
vi.mock("@/hooks/queries/search/use-saved-searches", () => ({
  useSavedSearches: () => ({ data: searches }),
  useDeleteSavedSearch: () => ({
    mutateAsync: deleteSpy,
    isPending: false,
  }),
}));
vi.mock("@/hooks/queries/search/use-shareable-teams", () => ({
  useShareableTeams: () => ({
    teams: [{ id: "t1", name: "Platform" }],
    teamName: (id: string | null) => (id === "t1" ? "Platform" : undefined),
  }),
}));
// The edit dialog's form is covered by search-page.test.tsx.
vi.mock("@/components/search-page/save-search-form", () => ({
  SaveSearchForm: () => <div data-testid="save-search-form" />,
}));

import { SavedSearchPanel } from "./saved-search-panel";

const renderPanel = () =>
  render(
    <SidebarProvider>
      <SavedSearchPanel />
    </SidebarProvider>,
  );

const mine: SavedSearch = {
  id: "s1",
  name: "My open bugs",
  query: "is:open label:bug",
  scope: "me",
  teamId: null,
  createdBy: { id: "u1", name: "Raisal" },
  canEdit: true,
};
const teamShare: SavedSearch = {
  id: "s2",
  name: "Changed this week",
  query: "updated:<7d",
  scope: "team",
  teamId: "t1",
  createdBy: { id: "u2", name: "Ayu" },
  canEdit: false,
};
const orgShare: SavedSearch = {
  id: "s3",
  name: "Urgent everywhere",
  query: "is:open priority:urgent",
  scope: "organization",
  teamId: null,
  createdBy: { id: "u1", name: "Raisal" },
  canEdit: true,
};

afterEach(() => {
  cleanup();
  searches = [];
  locationSearch = {};
  navigate.mockClear();
  deleteSpy.mockReset();
  deleteSpy.mockResolvedValue({ success: true });
});

describe("SavedSearchPanel", () => {
  it("groups rows into mine, team and everyone sections; hides empty ones", () => {
    searches = [mine, teamShare, orgShare];
    renderPanel();
    expect(
      screen.getByText("organization:search.yourSavedSearches"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/organization:search.sharedWithTeam/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("organization:search.sharedWithEveryone"),
    ).toBeInTheDocument();
    expect(screen.getByText("My open bugs")).toBeInTheDocument();
    expect(screen.getByText("Changed this week")).toBeInTheDocument();
    expect(screen.getByText("Urgent everywhere")).toBeInTheDocument();
  });

  it("hides sections that have no rows", () => {
    searches = [teamShare];
    renderPanel();
    expect(
      screen.queryByText("organization:search.yourSavedSearches"),
    ).toBeNull();
    expect(
      screen.queryByText("organization:search.sharedWithEveryone"),
    ).toBeNull();
  });

  it("runs a saved search and a new search through the URL", () => {
    searches = [mine];
    renderPanel();
    fireEvent.click(screen.getByText("My open bugs"));
    expect(navigate).toHaveBeenCalledWith({
      to: "/dashboard/organization/$organizationSlug/search",
      params: { organizationSlug: "acme" },
      search: { q: "is:open label:bug" },
    });
    fireEvent.click(screen.getByTestId("saved-search-new"));
    expect(navigate).toHaveBeenCalledWith({
      to: "/dashboard/organization/$organizationSlug/search",
      params: { organizationSlug: "acme" },
      search: { q: "" },
    });
  });

  it("marks the row whose query is in the URL as active", () => {
    searches = [mine, orgShare];
    locationSearch = { q: "is:open priority:urgent" };
    renderPanel();
    const active = screen.getByText("Urgent everywhere").closest("button");
    const idle = screen.getByText("My open bugs").closest("button");
    expect(active).toHaveAttribute("data-active", "true");
    expect(idle).toHaveAttribute("data-active", "false");
  });

  it("shows the row menu only where canEdit is true", () => {
    searches = [mine, teamShare];
    renderPanel();
    const menus = screen.getAllByRole("button", {
      name: /organization:search.rowMenu/,
    });
    expect(menus).toHaveLength(1);
    expect(menus[0]).toHaveAttribute(
      "aria-label",
      "organization:search.rowMenu:My open bugs",
    );
  });

  it("deletes a private search without asking", async () => {
    searches = [mine];
    renderPanel();
    fireEvent.click(
      screen.getByRole("button", { name: /organization:search.rowMenu/ }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        hidden: true,
        name: "organization:search.deleteItem",
      }),
    );
    await vi.waitFor(() => expect(deleteSpy).toHaveBeenCalledWith("s1"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("confirms before deleting a shared search", async () => {
    searches = [orgShare];
    renderPanel();
    fireEvent.click(
      screen.getByRole("button", { name: /organization:search.rowMenu/ }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        hidden: true,
        name: "organization:search.deleteItem",
      }),
    );
    expect(deleteSpy).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("organization:search.deleteSharedTitle");
    fireEvent.click(
      screen.getByRole("button", {
        name: "organization:search.deleteConfirm",
      }),
    );
    await vi.waitFor(() => expect(deleteSpy).toHaveBeenCalledWith("s3"));
  });

  it("opens the rename/share dialog from the row menu", async () => {
    searches = [mine];
    renderPanel();
    fireEvent.click(
      screen.getByRole("button", { name: /organization:search.rowMenu/ }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        hidden: true,
        name: "organization:search.editItem",
      }),
    );
    expect(await screen.findByTestId("save-search-form")).toBeInTheDocument();
  });
});
