import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
// the app's locale is initialised by importing it, as the app's entry does
import "@/lib/i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectsOverview } from "./projects-overview";

const permission = vi.hoisted(() => ({ canCreate: true, canUpdate: true }));
const state = vi.hoisted(() => ({ loading: false, empty: false }));

vi.mock("@/components/common/organization-layout", () => ({
  default: ({
    children,
    headerActions,
  }: {
    children: ReactNode;
    headerActions?: ReactNode;
  }) => (
    <div>
      <div data-testid="header-actions">{headerActions}</div>
      {children}
    </div>
  ),
}));

vi.mock("@/components/page-title", () => ({ default: () => null }));

vi.mock("@/hooks/queries/organization/use-active-organization", () => ({
  default: () => ({ data: { id: "org-1", slug: "acme" } }),
}));

vi.mock("@/hooks/use-organization-permission", () => ({
  useOrganizationPermission: () => ({
    canCreateProjects: () => permission.canCreate,
    canUpdateProjects: () => permission.canUpdate,
  }),
}));

vi.mock("@tanstack/react-router", () => ({
  // the real Link needs a router; an anchor that shows where it goes is what the test has to read
  Link: ({
    to,
    params,
    className,
    children,
  }: {
    to: string;
    params?: Record<string, string>;
    className?: string;
    children?: ReactNode;
  }) => (
    <a
      className={className}
      href={`${to}?${Object.entries(params ?? {})
        .map(([key, value]) => `${key}=${value}`)
        .join("&")}`}
    >
      {children}
    </a>
  ),
}));

vi.mock("./create-project-modal", () => ({ default: () => null }));

const base = {
  priority: null,
  leadTeamName: null,
  startDate: null,
  archivedAt: null,
  updatedAt: "2026-11-01T09:00:00.000Z",
  health: null,
  nextMilestone: null,
  initiative: null,
};
const progress = (completed: number, eligible: number) => ({
  completed,
  eligible,
  percent: eligible === 0 ? null : (completed / eligible) * 100,
});
const onboarding = {
  id: "i-1",
  name: "Onboarding & self-service",
  slug: "onb",
};
const reporting = { id: "i-2", name: "Self-serve reporting", slug: "rep" };

// "today" is 2026-12-10 (see beforeEach)
const live = [
  {
    ...base,
    id: "p-pilot",
    slug: "pilot",
    name: "Pilot at 5 sites",
    summary: "Signed build, five installs, pilot report",
    status: "started",
    leadUserName: "Raisal Wardana",
    targetDate: "2026-12-08",
    progress: progress(2, 6),
    initiative: onboarding,
    nextMilestone: {
      id: "m-1",
      name: "Pilot install at 5 sites",
      targetDate: "2026-12-08",
      progress: progress(3, 5),
    },
  },
  {
    ...base,
    id: "p-wizard",
    slug: "wizard",
    name: "Setup wizard",
    summary: "Rewrite in staging",
    status: "started",
    leadUserName: "Raisal Wardana",
    targetDate: "2027-03-12",
    progress: progress(9, 20),
    initiative: onboarding,
    nextMilestone: {
      id: "m-2",
      name: "Wizard step 3",
      targetDate: null,
      progress: progress(0, 0),
    },
  },
  {
    ...base,
    id: "p-checklist",
    slug: "checklist",
    name: "Onboarding checklist",
    summary: "The first-day list",
    status: "started",
    leadUserName: "Ada Lovelace",
    targetDate: "2026-12-19",
    progress: progress(4, 5),
    initiative: onboarding,
    nextMilestone: {
      id: "m-3",
      name: "Day-one signoff",
      targetDate: "2026-12-19",
      progress: progress(4, 5),
    },
  },
  {
    ...base,
    id: "p-email",
    slug: "email",
    name: "Email sequencing",
    summary: "Day-one and day-three mail",
    status: "completed",
    leadUserName: "Raisal Wardana",
    targetDate: "2026-11-20",
    updatedAt: "2026-12-01T09:00:00.000Z",
    progress: progress(8, 8),
    initiative: onboarding,
  },
  {
    ...base,
    id: "p-sched",
    slug: "sched",
    name: "Scheduling rebuild",
    summary: "Installer-owned calendars",
    status: "started",
    leadTeamId: "team-1",
    leadUserName: "Ada Lovelace",
    targetDate: "2027-03-15",
    progress: progress(3, 20),
    initiative: reporting,
    nextMilestone: {
      id: "m-4",
      name: "Calendar schema",
      targetDate: null,
      progress: progress(0, 0),
    },
  },
  {
    ...base,
    id: "p-loose",
    slug: "loose",
    name: "Loose idea",
    summary: "Not in any initiative",
    status: "planned",
    leadUserName: null,
    targetDate: null,
    progress: progress(0, 0),
  },
];
const archived = {
  ...base,
  id: "p-old",
  slug: "old",
  name: "Archived Project",
  summary: "Shelved",
  status: "planned",
  leadUserName: "Ada Lovelace",
  targetDate: null,
  archivedAt: "2026-01-01T00:00:00.000Z",
  progress: progress(0, 0),
  initiative: onboarding,
};

const useGetProjectsMock = vi.fn(
  ({ includeArchived }: { includeArchived?: boolean }) => ({
    data: state.empty ? [] : includeArchived ? [...live, archived] : live,
    isLoading: state.loading,
  }),
);
const unarchive = vi.hoisted(() => ({ mutate: vi.fn() }));
vi.mock("@/hooks/mutations/project/use-unarchive-project", () => ({
  default: () => unarchive,
}));
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: (args: { includeArchived?: boolean }) => useGetProjectsMock(args),
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 10, 12));
});

afterEach(() => {
  vi.useRealTimers();
  useGetProjectsMock.mockClear();
  state.loading = false;
  state.empty = false;
  permission.canCreate = true;
  permission.canUpdate = true;
  cleanup();
});

const rowOf = (name: string) => {
  const row = screen.getByText(name).closest("tr");
  if (!row) throw new Error(`no row for ${name}`);
  return within(row);
};
const groupTitles = () =>
  screen
    .getAllByRole("row")
    .filter((row) => row.querySelector("td[colspan]"))
    .map((row) => row.textContent);

describe("ProjectsOverview — the Ledger", () => {
  it("narrows the list to the projects one team leads", () => {
    render(<ProjectsOverview teamId="team-1" />);
    expect(screen.getByText("Scheduling rebuild")).toBeInTheDocument();
    expect(screen.queryByText("Setup wizard")).toBeNull();
    expect(screen.getByText("1 · 0 completed")).toBeInTheDocument();
  });

  it("heads the page with the live count and the status chips, All on by default", () => {
    render(<ProjectsOverview />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Projects" }),
    ).toBeInTheDocument();
    // six live projects, one of them completed
    expect(screen.getByText("6 · 1 completed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    for (const name of ["Started", "Planned", "Completed"]) {
      expect(screen.getByRole("button", { name })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    }
  });

  it("groups projects under initiative header rows: NAME · N, projects with none last", () => {
    render(<ProjectsOverview />);

    expect(groupTitles()).toEqual([
      "Onboarding & self-service · 4",
      "Self-serve reporting · 1",
      "No initiative · 1",
    ]);
    // the header row is uppercase through CSS, on the muted background
    const header = screen.getByText("Onboarding & self-service · 4");
    expect(header.closest("td")).toHaveClass("uppercase");
    expect(header.closest("tr")).toHaveClass("bg-muted");
  });

  it("has the six columns the Ledger names", () => {
    render(<ProjectsOverview />);

    expect(
      screen.getAllByRole("columnheader").map((head) => head.textContent),
    ).toEqual(["", "Project", "Done", "Next milestone", "Lead", "Target"]);
  });

  it("draws one row per project: dot, name linked to the project, summary, % and 4px bar", () => {
    render(<ProjectsOverview />);

    expect(
      screen
        .getAllByRole("row")
        .filter((row) => row.querySelector("td:not([colspan])")),
    ).toHaveLength(6);

    const wizard = rowOf("Setup wizard");
    expect(wizard.getByRole("link", { name: /Setup wizard/ })).toHaveAttribute(
      "href",
      expect.stringContaining("projectSlug=wizard"),
    );
    expect(wizard.getByText("Rewrite in staging")).toBeInTheDocument();
    // 9 of 20 tickets: 45%, said in words and drawn 4px high
    expect(wizard.getByText("45%")).toBeInTheDocument();
    const track = wizard
      .getByText("45%")
      .closest("td")
      ?.querySelector('[data-slot="progress-track"]');
    expect(track).toHaveClass("h-1");
    expect(track?.querySelector('[data-slot="progress-fill"]')).toHaveStyle({
      width: "45%",
    });
  });

  it("colours the dot by status: started blue, planned grey, completed green, overdue red", () => {
    render(<ProjectsOverview />);

    expect(
      rowOf("Setup wizard").getByRole("img", { name: "Started" }),
    ).toHaveClass("text-tone-blue");
    expect(
      rowOf("Loose idea").getByRole("img", { name: "Planned" }),
    ).toHaveClass("text-tone-gray");
    expect(
      rowOf("Email sequencing").getByRole("img", { name: "Completed" }),
    ).toHaveClass("text-tone-green");
    // started, but its next milestone is two days past: at risk, red
    expect(
      rowOf("Pilot at 5 sites").getByRole("img", { name: "At risk" }),
    ).toHaveClass("text-tone-red");
  });

  it("names the next milestone with its sub-progress, or a dash when none is left", () => {
    render(<ProjectsOverview />);

    const pilot = rowOf("Pilot at 5 sites");
    expect(pilot.getByText("Pilot install at 5 sites")).toBeInTheDocument();
    expect(pilot.getByText("· 3/5 tickets")).toBeInTheDocument();
    // a milestone with no tickets prints no "0/0"
    const wizard = rowOf("Setup wizard");
    expect(wizard.getByText("Wizard step 3")).toBeInTheDocument();
    expect(wizard.queryByText(/0\/0/)).toBeNull();
    // a finished project has no next milestone: its one dash
    expect(rowOf("Email sequencing").getAllByText("—")).toHaveLength(1);
  });

  it("shows the lead as a 24px initials disc, and a dash for no lead", () => {
    render(<ProjectsOverview />);

    const disc = rowOf("Pilot at 5 sites").getByText("RW");
    expect(disc.closest('[data-slot="avatar"]')).toHaveClass("size-6");
    expect(rowOf("Onboarding checklist").getByText("AL")).toBeInTheDocument();
    expect(rowOf("Loose idea").queryByText(/^[A-Z]{2}$/)).toBeNull();
  });

  it("an archived row offers Restore to a project-updater, and clicking it unarchives", () => {
    render(<ProjectsOverview />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Include archived" }));

    const restore = rowOf("Archived Project").getByRole("button", {
      name: "Unarchive",
    });
    restore.click();
    expect(unarchive.mutate).toHaveBeenCalledWith({ id: expect.any(String) });

    permission.canUpdate = false;
    cleanup();
    render(<ProjectsOverview />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Include archived" }));
    expect(
      rowOf("Archived Project").queryByRole("button", { name: "Unarchive" }),
    ).toBeNull();
  });

  it("dates the target: overdue red bold, under 14 days amber bold, otherwise plain, done neutral", () => {
    render(<ProjectsOverview />);

    expect(rowOf("Pilot at 5 sites").getByText("overdue 2d")).toHaveClass(
      "text-tone-red",
      "font-semibold",
    );
    expect(rowOf("Onboarding checklist").getByText("in 9d")).toHaveClass(
      "text-tone-amber",
      "font-semibold",
    );
    const later = rowOf("Setup wizard").getByText("Mar 12");
    expect(later).not.toHaveClass("text-tone-red");
    expect(later).not.toHaveClass("text-tone-amber");
    expect(later).not.toHaveClass("font-semibold");
    const done = rowOf("Email sequencing").getByText("done Dec 1");
    expect(done).not.toHaveClass("text-tone-red");
    expect(done).not.toHaveClass("text-tone-amber");
  });

  it("filters by status chip, keeps the groups that still have rows, and the live count", () => {
    render(<ProjectsOverview />);

    fireEvent.click(screen.getByRole("button", { name: "Completed" }));
    expect(screen.getByRole("button", { name: "Completed" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByText("Email sequencing")).toBeInTheDocument();
    expect(screen.queryByText("Setup wizard")).toBeNull();
    expect(screen.queryByText("Loose idea")).toBeNull();
    expect(groupTitles()).toEqual(["Onboarding & self-service · 1"]);
    expect(screen.getByText("6 · 1 completed")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Planned" }));
    expect(screen.getByText("Loose idea")).toBeInTheDocument();
    expect(screen.queryByText("Email sequencing")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByText("Setup wizard")).toBeInTheDocument();
    expect(screen.getByText("Email sequencing")).toBeInTheDocument();
  });

  it("keeps archived projects out until Include archived is checked, then under an Archived · N group at the bottom", () => {
    render(<ProjectsOverview />);

    expect(screen.queryByText("Archived Project")).toBeNull();
    expect(useGetProjectsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org-1",
        includeArchived: false,
      }),
    );

    fireEvent.click(screen.getByRole("checkbox", { name: "Include archived" }));

    expect(useGetProjectsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ includeArchived: true }),
    );
    // the archived project is not counted under its initiative; its group is last
    expect(groupTitles()).toEqual([
      "Onboarding & self-service · 4",
      "Self-serve reporting · 1",
      "No initiative · 1",
      "Archived · 1",
    ]);
    const rows = screen.getAllByRole("row");
    const at = rows.findIndex((row) => row.textContent === "Archived · 1");
    expect(rows[at + 1]).toHaveTextContent("Archived Project");
    expect(rows).toHaveLength(at + 2);
    // the live count stays about live projects
    expect(screen.getByText("6 · 1 completed")).toBeInTheDocument();
  });

  it("keeps New project in the header, only where the viewer may create", () => {
    const { unmount } = render(<ProjectsOverview />);
    expect(
      within(screen.getByTestId("header-actions")).getByRole("button", {
        name: "New project",
      }),
    ).toBeInTheDocument();
    unmount();

    permission.canCreate = false;
    render(<ProjectsOverview />);
    expect(screen.queryByRole("button", { name: "New project" })).toBeNull();
  });

  it("shows skeletons while loading, and no table", () => {
    state.loading = true;
    const { container } = render(<ProjectsOverview />);

    expect(screen.queryByRole("table")).toBeNull();
    expect(
      container.querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThan(0);
  });

  it("shows the empty state, with Create for those who may, when there are no projects", () => {
    state.empty = true;
    render(<ProjectsOverview />);

    expect(screen.getByTestId("projects-empty")).toBeInTheDocument();
    expect(screen.getByText("No projects yet")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(
      screen.getAllByRole("button", { name: "New project" }).length,
    ).toBeGreaterThan(0);
  });
});
