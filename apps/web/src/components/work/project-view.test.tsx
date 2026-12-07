import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
// the app's locale is initialised by importing it, as the app's entry does
import "./work-test-strings";
import { afterEach, describe, expect, it, vi } from "vitest";

const viewport = vi.hoisted(() => ({ mobile: false }));
vi.mock("@/hooks/use-mobile", () => ({
  useIsMobile: () => viewport.mobile,
}));
vi.mock("@tanstack/react-router", () => ({
  // the real Link needs a router; an anchor that shows where it goes is what the test has to read
  Link: ({
    to,
    params,
    search,
    className,
    "aria-label": label,
    children,
  }: {
    to: string;
    params?: Record<string, string>;
    search?: Record<string, string>;
    className?: string;
    "aria-label"?: string;
    children?: ReactNode;
  }) => {
    const query = new URLSearchParams({
      ...params,
      ...search,
    }).toString();
    return (
      <a className={className} aria-label={label} href={`${to}?${query}`}>
        {children}
      </a>
    );
  },
}));

import type { ProjectMilestone } from "@/fetchers/project/get-project-milestones";
import type { ProjectTicket } from "@/fetchers/project/get-project-tickets";
import {
  type ProjectDetail,
  ProjectPage,
  type ProjectUpdateItem,
  useProjectPath,
} from "./project-view";

afterEach(() => {
  cleanup();
  viewport.mobile = false;
});

// the day the approved set was drawn for
const NOW = new Date("2026-11-26T09:00:00Z");

const share = (completed: number, eligible: number) => ({
  completed,
  eligible,
  percent: eligible === 0 ? null : (completed / eligible) * 100,
});

const project = (over: Partial<ProjectDetail> = {}): ProjectDetail => ({
  id: "p1",
  slug: "installer-pilot",
  name: "Installer pilot",
  summary: "Three installers, unaided",
  description: "Signed builds, installed without our help.",
  successCriteria: "Five sites installed on a signed build.",
  status: "started",
  priority: "high",
  leadUserName: "Bimo Prakoso",
  leadTeamName: null,
  startDate: "2026-11-10",
  targetDate: "2026-12-19",
  archivedAt: null,
  progress: share(3, 10),
  health: null,
  leadUserId: "u1",
  leadTeamId: null,
  icon: "Layout",
  color: null,
  orgPrivilege: "edit",
  viewerPrivilege: "edit",
  initiative: {
    id: "i1",
    name: "Faster customer onboarding",
    slug: "faster-customer-onboarding",
  },
  ...over,
});

const milestone = (over: Partial<ProjectMilestone> = {}): ProjectMilestone => ({
  id: "m1",
  projectId: "p1",
  name: "Signed Windows binaries",
  description: "A signed installer for every build we ship.",
  targetDate: "2026-11-18",
  rank: 0,
  completedAt: null,
  completedBy: null,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  progress: share(1, 3),
  ...over,
});

const milestones = [
  milestone(),
  milestone({
    id: "m2",
    name: "Pilot install at 5 sites",
    description: null,
    targetDate: "2026-12-02",
    rank: 1,
    progress: share(2, 5),
  }),
  milestone({
    id: "m3",
    name: "Pilot report",
    description: null,
    targetDate: "2026-12-15",
    rank: 2,
    progress: share(0, 2),
  }),
];

const ticket = (over: Partial<ProjectTicket>): ProjectTicket => ({
  id: "t1",
  boardId: "b1",
  boardSlug: "installer-pilot",
  boardName: "Installer pilot",
  number: 151,
  key: "PLT-151",
  title: "Rebuild signing pipeline",
  status: "to-do",
  priority: "urgent",
  archivedAt: null,
  startDate: null,
  dueDate: "2026-11-18",
  projectMilestoneId: "m1",
  rank: 0,
  addedAt: "2026-11-01T00:00:00.000Z",
  addedBy: "u1",
  ...over,
});

const tickets = [
  ticket({}),
  ticket({
    id: "t2",
    key: "PLT-142",
    title: "Sign the Windows installer binary",
    status: "in-progress",
    dueDate: "2026-11-20",
  }),
  ticket({
    id: "t3",
    key: "PLT-160",
    title: "Verify signature on Windows 11",
    status: "done",
    dueDate: "2026-11-15",
  }),
  ticket({
    id: "t4",
    key: "PLT-158",
    title: "Collect first-run telemetry",
    status: "done",
    projectMilestoneId: "m2",
  }),
];

const latest = { health: "at-risk", createdAt: "2026-11-22T09:00:00Z" };
const updates: ProjectUpdateItem[] = [
  {
    id: "u1",
    content:
      "Signed binaries still fail on Windows 11; half the pilot installs are blocked.",
    health: "at-risk",
    createdAt: "2026-11-22T09:00:00Z",
    authorName: "Ayu Saraswati",
  },
];

function draw(over: Partial<React.ComponentProps<typeof ProjectPage>> = {}) {
  const on = {
    edit: vi.fn(),
    archive: vi.fn(),
    addMilestone: vi.fn(),
    editMilestone: vi.fn(),
    completeMilestone: vi.fn(),
    reopenMilestone: vi.fn(),
    deleteMilestone: vi.fn(),
    publish: vi.fn(),
  };
  const utils = render(
    <ProjectPage
      project={project()}
      tickets={tickets}
      milestones={milestones}
      latest={latest}
      updates={updates}
      organizationSlug="acme"
      now={NOW}
      can={{ edit: true }}
      on={on}
      resources={<p>the resources stand in</p>}
      {...over}
    />,
  );
  return { ...utils, on };
}

const tile = (label: string) =>
  screen.getByText(label).closest('[data-slot="stat"]') as HTMLElement;

describe("ProjectPage", () => {
  it("the header says what the project is and how it stands", () => {
    draw();
    expect(
      screen.getByRole("heading", { name: "Installer pilot" }),
    ).toBeInTheDocument();
    const header = screen
      .getByRole("heading", { name: "Installer pilot" })
      .closest('[data-slot="work-header"]') as HTMLElement;
    expect(
      within(header).getByRole("img", { name: "Started" }),
    ).toBeInTheDocument();
    expect(
      within(header).getByRole("img", { name: "At risk" }),
    ).toBeInTheDocument();
    expect(within(header).getByText("Bimo Prakoso")).toBeInTheDocument();
    expect(within(header).getByText("Nov 10")).toBeInTheDocument();
    expect(within(header).getByText("Dec 19")).toBeInTheDocument();
    expect(within(header).getByText("in 23 days")).toBeInTheDocument();
    expect(within(header).getByText("High")).toBeInTheDocument();
    expect(within(header).getByText("In initiative")).toBeInTheDocument();
    // the path up to the initiative is one click away
    const up = screen.getByRole("link", {
      name: "Faster customer onboarding",
    });
    expect(up).toHaveAttribute(
      "href",
      expect.stringContaining("initiativeSlug=faster-customer-onboarding"),
    );
  });

  it("a project with no report yet says No update", () => {
    draw({ latest: null });
    expect(screen.getByRole("img", { name: "No update" })).toBeInTheDocument();
  });

  it("a finished project carries no countdown", () => {
    draw({ project: project({ status: "completed" }) });
    expect(screen.getByRole("img", { name: "Completed" })).toBeInTheDocument();
    expect(screen.queryByText(/in \d+ days|days overdue/)).toBeNull();
    expect(screen.getByText("Dec 19")).toBeInTheDocument();
  });

  it("four figures, each counting what its label says", () => {
    draw();
    const done = tile("Tickets done");
    expect(done).toHaveTextContent("30%");
    expect(done).toHaveTextContent("3 of 10");
    const complete = tile("Milestones complete");
    expect(complete).toHaveTextContent("0%");
    expect(complete).toHaveTextContent("0 of 3");
    const working = tile("Tickets in progress");
    // one of the four tickets is being worked on
    expect(working).toHaveTextContent("1");
    expect(working).toHaveTextContent("of 4 tickets");
    expect(working.querySelectorAll('[data-slot="stat-segment"]')).toHaveLength(
      4,
    );
    const overdue = tile("Milestones overdue");
    expect(overdue).toHaveTextContent("1");
    expect(overdue).toHaveTextContent("of 3 milestones");
    // bad news wears its tone on the figure
    expect(
      within(overdue).getByText("1", { selector: "[data-slot='stat-value']" }),
    ).toHaveClass("text-tone-red");
  });

  it("the milestones stand in one table, a line each, in their order", () => {
    draw();
    const table = screen.getByRole("table", { name: "Milestones" });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(4);
    const names = within(table)
      .getAllByRole("link")
      .filter((link) => /tickets/.test(link.getAttribute("href") ?? ""))
      .map((link) => link.querySelector("span")?.textContent);
    expect(names).toEqual([
      "Signed Windows binaries",
      "Pilot install at 5 sites",
      "Pilot report",
    ]);
    const first = rows[1] as HTMLElement;
    expect(first).toHaveTextContent("In progress");
    expect(first).toHaveTextContent("Nov 18");
    expect(first).toHaveTextContent("8 days overdue");
    expect(first).toHaveTextContent("1 of 3");
    expect(first).toHaveTextContent("33%");
    // a milestone's name opens its tickets, narrowed to it
    expect(
      within(first).getByRole("link", { name: /Signed Windows/ }),
    ).toHaveAttribute("href", expect.stringContaining("milestone=m1"));
  });

  it("a milestone's name is also the word for its tickets on a phone", () => {
    viewport.mobile = true;
    draw();
    expect(screen.queryByRole("table")).toBeNull();
    const list = screen.getByRole("list", { name: "Milestones" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(list).toHaveTextContent("Signed Windows binaries");
    expect(list).toHaveTextContent("8 days overdue");
  });

  it("one milestone opens at a time to nest its tickets", () => {
    draw();
    // only the two milestones that hold tickets can open
    expect(
      screen.getAllByRole("button", { name: /^Show \d+ tickets?$/ }),
    ).toHaveLength(2);
    // a closed row's chevron points right, an open one down, as in the approved set
    const show = screen.getByRole("button", { name: "Show 3 tickets" });
    expect(show).not.toHaveClass("rotate-90");
    fireEvent.click(show);
    expect(screen.getByRole("button", { name: "Hide 3 tickets" })).toHaveClass(
      "rotate-90",
    );
    const table = screen.getByRole("table", { name: "Milestones" });
    expect(
      within(table).getByRole("link", { name: /^PLT-151/ }),
    ).toHaveAttribute(
      "href",
      expect.stringContaining("boardSlug=installer-pilot&taskId=t1"),
    );
    expect(
      within(table).getByRole("img", { name: "In Progress" }),
    ).toBeInTheDocument();
    expect(
      within(table).getByRole("img", { name: "Done" }),
    ).toBeInTheDocument();
    expect(within(table).getByText("6 days overdue")).toBeInTheDocument();
    // five rows: the head, three milestones, and the three tickets under the first
    expect(within(table).getAllByRole("row")).toHaveLength(7);
    expect(
      screen.getByRole("button", { name: "Hide 3 tickets" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show 1 ticket" }));
    expect(
      screen.getByRole("button", { name: "Show 3 tickets" }),
    ).toBeInTheDocument();
    expect(
      within(table).getByText("Collect first-run telemetry"),
    ).toBeInTheDocument();
  });

  it("a ticket that is done is not late, whatever its date", () => {
    draw();
    fireEvent.click(screen.getByRole("button", { name: "Show 3 tickets" }));
    const table = screen.getByRole("table", { name: "Milestones" });
    const done = within(table).getByRole("link", { name: /^PLT-160/ });
    const row = done.closest("tr") as HTMLElement;
    expect(row).toHaveTextContent("Nov 15");
    expect(row).not.toHaveTextContent(/overdue/);
    expect(row).toHaveTextContent("Done");
  });

  it("a milestone's actions sit in its row's menu, for those who may edit", () => {
    const { on } = draw();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Actions for Signed Windows binaries",
      }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Complete" }));
    expect(on.completeMilestone).toHaveBeenCalledWith(
      expect.objectContaining({ id: "m1" }),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Actions for Signed Windows binaries",
      }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete milestone" }));
    expect(on.deleteMilestone).toHaveBeenCalledWith(
      expect.objectContaining({ id: "m1" }),
    );
  });

  it("a finished milestone offers Reopen, not Complete", () => {
    draw({
      milestones: [
        milestone({
          completedAt: "2026-11-20T00:00:00.000Z",
          progress: share(3, 3),
        }),
      ],
      tickets: [],
    });
    expect(screen.getByRole("img", { name: "Completed" })).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Actions for Signed Windows binaries",
      }),
    );
    expect(
      screen.getByRole("menuitem", { name: "Reopen" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Complete" })).toBeNull();
  });

  it("who may only look gets no way of writing", () => {
    draw({ can: { edit: false } });
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add milestone" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Publish update" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Actions for/ })).toBeNull();
    // the table is still all there
    expect(
      screen.getByRole("table", { name: "Milestones" }),
    ).toBeInTheDocument();
  });

  it("the updates say who wrote them, when, how things stood, and what they wrote", () => {
    const { on } = draw();
    expect(screen.getByText("Project updates").parentElement).toHaveTextContent(
      "1",
    );
    const list = screen.getByRole("list", { name: "Project updates" });
    expect(within(list).getByText("Ayu Saraswati")).toBeInTheDocument();
    expect(within(list).getByText("4 days ago")).toBeInTheDocument();
    expect(
      within(list).getByRole("img", { name: "At risk" }),
    ).toBeInTheDocument();
    expect(
      within(list).getByText(/Signed binaries still fail on Windows 11/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Publish update" }));
    expect(on.publish).toHaveBeenCalledTimes(1);
  });

  it("the rail keeps the properties, the way to put the project away, and its resources", () => {
    const { on } = draw();
    const rail = screen.getByRole("complementary", { name: "Properties" });
    expect(within(rail).getByText("Last update")).toBeInTheDocument();
    expect(within(rail).getByText("4 days ago")).toBeInTheDocument();
    expect(
      within(rail).getByText("Five sites installed on a signed build."),
    ).toBeInTheDocument();
    expect(
      within(rail).getByText("the resources stand in"),
    ).toBeInTheDocument();
    fireEvent.click(within(rail).getByRole("button", { name: "Archive" }));
    expect(on.archive).toHaveBeenCalledTimes(1);
  });

  it("an archived project keeps its page and loses every way of writing", () => {
    draw({ project: project({ archivedAt: "2026-11-25T00:00:00.000Z" }) });
    expect(screen.getByRole("img", { name: "Archived" })).toBeInTheDocument();
    expect(screen.queryByText(/in \d+ days|days overdue/)).toBeNull();
    for (const name of ["Edit", "Add milestone", "Publish update", "Archive"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryByRole("button", { name: /^Actions for/ })).toBeNull();
    expect(
      screen.getByRole("table", { name: "Milestones" }),
    ).toBeInTheDocument();
  });

  it("a project without a milestone says so and offers the first one", () => {
    const { on } = draw({ milestones: [], tickets: [] });
    expect(screen.getByText("No milestones yet")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add milestone" }));
    expect(on.addMilestone).toHaveBeenCalledTimes(1);
    // and its figures hold nothing
    expect(tile("Milestones complete")).toHaveTextContent("—");
  });

  it("Edit opens the project's form", () => {
    const { on } = draw();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(on.edit).toHaveBeenCalledTimes(1);
  });
});

describe("the project's path", () => {
  // S1 (KFL-422): the path starts at "Work", the word the owner reads for the
  // Work list (candidates/W3/home.html:99, spec D6), through the real lazy
  // strings; fails today because work:context is "Context"
  // (i18n/lazy/en-US-work.json:48), read at project-view.tsx:142.
  it("starts at Work, a link up to the list", () => {
    const { result } = renderHook(() => useProjectPath(project(), "acme"));
    expect(result.current[0]?.label).toBe("Work");
    expect(result.current[0]?.link).toBeTruthy();
  });

  it("leads up through its initiative when there is one", () => {
    draw({ project: project({ initiative: null }) });
    expect(screen.queryByText("In initiative")).toBeNull();
  });

  it("on the project's own pages the project is what is open, so it is the last step", () => {
    const { result } = renderHook(() => useProjectPath(project(), "acme"));
    const steps = result.current;
    expect(steps.map((step) => step.label).slice(1)).toEqual([
      project().initiative?.name,
      project().name,
    ]);
    expect(steps.at(-1)?.link).toBeUndefined();
  });

  it("with one of its milestones open, the project becomes the step back", () => {
    const { result } = renderHook(() =>
      useProjectPath(project(), "acme", "Rebuild signing pipeline"),
    );
    const steps = result.current;
    expect(steps.map((step) => step.label).slice(1)).toEqual([
      project().initiative?.name,
      project().name,
      "Rebuild signing pipeline",
    ]);
    // every step above what is open is a way up; what is open is not
    expect(steps[0]?.link).toBeTruthy();
    expect(steps[1]?.link).toBeTruthy();
    expect(steps[2]?.link).toBeTruthy();
    expect(steps.at(-1)?.link).toBeUndefined();
  });
});

// the route the ticket links are built from is the one the app uses
describe("ticket links", () => {
  it("open the ticket on its own board", () => {
    draw();
    fireEvent.click(screen.getByRole("button", { name: "Show 3 tickets" }));
    const table = screen.getByRole("table", { name: "Milestones" });
    const open = within(table).getByRole("link", {
      name: "Open Rebuild signing pipeline",
    });
    expect(open).toHaveAttribute(
      "href",
      expect.stringContaining("/board/$boardSlug/task/$taskId"),
    );
    expect(open).toHaveAttribute(
      "href",
      expect.stringContaining("boardSlug=installer-pilot"),
    );
  });
});
