import "@/test/no-animations";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SavedSearch } from "@/fetchers/search/search-page";

const { createSpy, updateSpy } = vi.hoisted(() => ({
  createSpy: vi.fn(),
  updateSpy: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options?.name ? `${key}:${options.name}` : key,
  }),
}));
vi.mock("@/lib/toast", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));
vi.mock("@/hooks/queries/organization/use-active-organization", () => ({
  default: () => ({
    data: { id: "org-1", slug: "acme", name: "Acme" },
  }),
}));
vi.mock("@/hooks/queries/board/use-get-boards", () => ({
  default: () => ({
    data: [{ id: "b1", name: "Pilot line", slug: "kfl" }],
  }),
}));
vi.mock("@/hooks/queries/label/use-get-labels-by-organization", () => ({
  default: () => ({
    data: [
      {
        id: "l1",
        name: "bug",
        color: "#f00",
        source: "kaneo",
        taskId: null,
        organizationId: "org-1",
        createdAt: "",
      },
      {
        id: "l2",
        name: "bug",
        color: "#f00",
        source: "kaneo",
        taskId: "t2",
        organizationId: "org-1",
        createdAt: "",
      },
    ],
  }),
}));
vi.mock(
  "@/hooks/queries/organization-members/use-get-active-organization-members",
  () => ({
    useGetActiveOrganizationMembers: () => ({
      data: { members: [{ userId: "u2", user: { name: "Ayu Saraswati" } }] },
    }),
  }),
);
vi.mock("@/hooks/queries/search/use-saved-searches", () => ({
  useCreateSavedSearch: () => ({
    mutateAsync: createSpy,
    isPending: false,
  }),
  useUpdateSavedSearch: () => ({
    mutateAsync: updateSpy,
    isPending: false,
  }),
}));
vi.mock("@/hooks/queries/search/use-shareable-teams", () => ({
  useShareableTeams: () => ({
    teams: [{ id: "t1", name: "Platform" }],
    teamName: (id: string | null) => (id === "t1" ? "Platform" : undefined),
  }),
}));

import { FilterChips } from "./filter-chips";
import { SaveSearchForm } from "./save-search-form";

afterEach(() => {
  cleanup();
  createSpy.mockReset();
  updateSpy.mockReset();
  createSpy.mockResolvedValue({});
  updateSpy.mockResolvedValue({});
});

describe("FilterChips", () => {
  it("renders one chip per filter token; text stays text", () => {
    render(
      <FilterChips
        onCommit={vi.fn()}
        organizationId="org-1"
        query="is:open pump -label:site"
      />,
    );
    expect(screen.getByTestId("filter-chip-0")).toBeInTheDocument();
    expect(screen.queryByTestId("filter-chip-1")).toBeNull();
    expect(screen.getByTestId("filter-chip-2")).toBeInTheDocument();
  });

  it("flips is/is not on the operator and rewrites only that token", () => {
    const onCommit = vi.fn();
    render(
      <FilterChips
        onCommit={onCommit}
        organizationId="org-1"
        query="pump -label:site priority:high"
      />,
    );
    const ops = screen.getAllByRole("button", {
      name: "organization:search.opToggle",
    });
    fireEvent.click(ops[0]);
    expect(onCommit).toHaveBeenCalledWith("pump label:site priority:high");
  });

  it("removes a chip without touching the rest of the text", () => {
    const onCommit = vi.fn();
    render(
      <FilterChips
        onCommit={onCommit}
        organizationId="org-1"
        query="is:open pump label:bug"
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "organization:search.removeFilter:organization:search.filterState",
      }),
    );
    expect(onCommit).toHaveBeenCalledWith("pump label:bug");
  });

  it("toggles one value inside the chip's comma list", async () => {
    const onCommit = vi.fn();
    render(
      <FilterChips
        onCommit={onCommit}
        organizationId="org-1"
        query="priority:urgent,high"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "urgent, high" }));
    const item = await screen.findByRole("menuitemcheckbox", {
      hidden: true,
      name: "tasks:priority.high",
    });
    fireEvent.click(item);
    expect(onCommit).toHaveBeenCalledWith("priority:urgent");
  });

  it("drops the chip when its last value is unticked", async () => {
    const onCommit = vi.fn();
    render(
      <FilterChips
        onCommit={onCommit}
        organizationId="org-1"
        query="pump label:bug"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "bug" }));
    const item = await screen.findByRole("menuitemcheckbox", {
      hidden: true,
      name: "bug",
    });
    fireEvent.click(item);
    expect(onCommit).toHaveBeenCalledWith("pump");
  });

  it("lists a label once, however many tickets carry it", async () => {
    render(
      <FilterChips
        onCommit={vi.fn()}
        organizationId="org-1"
        query="label:bug"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "bug" }));
    expect(
      await screen.findAllByRole("menuitemcheckbox", { hidden: true }),
    ).toHaveLength(1);
  });

  it("says that several labels must all match", () => {
    render(
      <FilterChips
        onCommit={vi.fn()}
        organizationId="org-1"
        query="label:bug,site priority:high,low"
      />,
    );
    expect(
      screen.getByText("organization:search.opIsAllOf"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("organization:search.opIsAnyOf"),
    ).toBeInTheDocument();
  });

  it("adds a filter through the + Filter menu", async () => {
    const onCommit = vi.fn();
    render(
      <FilterChips onCommit={onCommit} organizationId="org-1" query="pump" />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "organization:search.addFilter" }),
    );
    const sub = await screen.findByRole("menuitem", {
      hidden: true,
      name: "organization:search.filterPriority",
    });
    fireEvent.click(sub);
    const value = await screen.findByRole("menuitemcheckbox", {
      hidden: true,
      name: "tasks:priority.urgent",
    });
    fireEvent.click(value);
    expect(onCommit).toHaveBeenCalledWith("pump priority:urgent");
  });
});

const savedRow: SavedSearch = {
  id: "s1",
  name: "My open bugs",
  query: "is:open label:bug",
  scope: "me",
  teamId: null,
  createdBy: { id: "u1", name: "Raisal" },
  canEdit: true,
};

describe("SaveSearchForm", () => {
  it("creates a me-scope search with the current query", async () => {
    const onDone = vi.fn();
    render(
      <SaveSearchForm onDone={onDone} organizationId="org-1" query="is:open" />,
    );
    fireEvent.change(
      screen.getByRole("textbox", { name: "organization:search.nameLabel" }),
      { target: { value: "Open things" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "organization:search.save" }),
    );
    await vi.waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(createSpy).toHaveBeenCalledWith({
      name: "Open things",
      query: "is:open",
      scope: "me",
    });
    // The server rejects `teamId: null`; the key must not reach it.
    expect(
      JSON.parse(JSON.stringify(createSpy.mock.calls[0][0])),
    ).not.toHaveProperty("teamId");
  });

  it("shares with a picked team", async () => {
    render(
      <SaveSearchForm
        onDone={vi.fn()}
        organizationId="org-1"
        query="is:open"
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: /Platform/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "organization:search.save" }),
    );
    await vi.waitFor(() => expect(createSpy).toHaveBeenCalled());
    expect(createSpy.mock.calls[0][0]).toMatchObject({
      scope: "team",
      teamId: "t1",
    });
  });

  it("edits name and scope of an existing search", async () => {
    const onDone = vi.fn();
    render(
      <SaveSearchForm
        initial={savedRow}
        onDone={onDone}
        organizationId="org-1"
      />,
    );
    const box = screen.getByRole("textbox", {
      name: "organization:search.nameLabel",
    });
    expect(box).toHaveValue("My open bugs");
    fireEvent.change(box, { target: { value: "Renamed" } });
    fireEvent.click(
      screen.getByRole("radio", {
        name: /organization:search.scopeEveryone/,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "organization:search.save" }),
    );
    await vi.waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(updateSpy).toHaveBeenCalledWith({
      id: "s1",
      name: "Renamed",
      scope: "organization",
    });
  });
});
