import "@/test/no-animations";
import {
  cleanup,
  fireEvent,
  render,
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

import {
  type InitiativeDetail,
  type InitiativeProject,
  InitiativeView,
  initiativeFigures,
} from "./initiative-view";
import type { ResourceRow } from "./resource-list";
import type { UpdateRow } from "./update-card";
import { detailRoute, projectRoute } from "./work-routes";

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

const milestone = (over: Record<string, unknown>) => ({
  id: "m1",
  name: "Signed Windows binaries",
  targetDate: "2026-11-18",
  completedAt: null,
  rank: 0,
  progress: share(1, 3),
  ...over,
});

const pilot: InitiativeProject = {
  id: "p1",
  slug: "installer-pilot",
  name: "Installer pilot",
  summary: "Three installers, unaided",
  status: "started",
  archivedAt: null,
  priority: "high",
  startDate: "2026-11-10",
  targetDate: "2026-12-19",
  health: "at-risk",
  progress: share(3, 10),
  milestones: [
    milestone({}),
    milestone({
      id: "m2",
      name: "Pilot install at 5 sites",
      targetDate: "2026-12-02",
      rank: 1,
      progress: share(2, 5),
    }),
    milestone({
      id: "m3",
      name: "Pilot report",
      targetDate: "2026-12-15",
      rank: 2,
      progress: share(0, 2),
    }),
  ],
};
const wizard: InitiativeProject = {
  ...pilot,
  id: "p2",
  slug: "setup-wizard",
  name: "Setup wizard",
  startDate: "2026-11-20",
  targetDate: "2027-01-30",
  health: "on-track",
  progress: share(4, 10),
  milestones: [
    milestone({
      id: "m4",
      name: "Staging release",
      targetDate: "2026-11-25",
      completedAt: "2026-11-25T10:00:00.000Z",
      progress: share(3, 3),
    }),
    milestone({
      id: "m5",
      name: "First five installs",
      targetDate: "2026-12-10",
      rank: 1,
      progress: share(1, 4),
    }),
    milestone({
      id: "m6",
      name: "GA",
      targetDate: "2027-01-15",
      rank: 2,
      progress: share(0, 3),
    }),
  ],
};
const checklist: InitiativeProject = {
  ...pilot,
  id: "p3",
  slug: "onboarding-checklist",
  name: "Onboarding checklist",
  startDate: null,
  targetDate: "2026-12-05",
  health: null,
  progress: share(0, 2),
  milestones: [],
};
const sequencing: InitiativeProject = {
  ...pilot,
  id: "p4",
  slug: "email-sequencing",
  name: "Email sequencing",
  status: "completed",
  startDate: "2026-10-20",
  targetDate: "2026-11-10",
  health: "on-track",
  progress: share(4, 4),
  milestones: [
    milestone({
      id: "m7",
      name: "Trial plan live",
      targetDate: "2026-11-05",
      completedAt: "2026-11-05T10:00:00.000Z",
      progress: share(4, 4),
    }),
  ],
};
const legacy: InitiativeProject = {
  ...pilot,
  id: "p5",
  slug: "legacy-setup-guide",
  name: "Legacy setup guide",
  status: "started",
  archivedAt: "2026-10-01T00:00:00.000Z",
  startDate: null,
  targetDate: null,
  health: null,
  progress: share(0, 0),
  milestones: [],
};

const detail = (over: Partial<InitiativeDetail> = {}): InitiativeDetail => ({
  id: "i1",
  slug: "onboarding",
  name: "Faster customer onboarding",
  status: "active",
  archivedAt: null,
  objective: "Reduce the time it takes a new customer to get set up.",
  successCriteria: "Median setup below one day",
  ownerName: "Ayu Saraswati",
  leadTeamName: "Platform",
  priority: "high",
  targetDate: "2026-12-31",
  latestUpdate: { health: "at-risk" },
  rollup: {
    total: 5,
    completed: 1,
    active: 3,
    atRisk: 1,
    tickets: share(11, 26),
    milestones: { completed: 2, total: 7 },
  },
  projects: [pilot, wizard, checklist, sequencing, legacy],
  ...over,
});

const updates: UpdateRow[] = [
  {
    kind: "project",
    id: "p2",
    name: "Setup wizard",
    slug: "setup-wizard",
    updateId: "u1",
    content: "Wizard rewrite is in staging.",
    health: "on-track",
    createdAt: "2026-11-25T09:00:00Z",
    authorName: "Bimo Prakoso",
  },
  {
    kind: "initiative",
    id: "i1",
    name: "Faster customer onboarding",
    slug: "onboarding",
    updateId: "u2",
    content: "The pilot is live, but median setup still takes five days.",
    health: "at-risk",
    createdAt: "2026-11-23T09:00:00Z",
    authorName: "Ayu Saraswati",
  },
  {
    kind: "project",
    id: "p1",
    name: "Installer pilot",
    slug: "installer-pilot",
    updateId: "u3",
    content: "Signed binaries still fail on Windows 11.",
    health: "at-risk",
    createdAt: "2026-11-22T09:00:00Z",
    authorName: "Ayu Saraswati",
  },
];

const resources: ResourceRow[] = [
  {
    id: "l1",
    resourceId: "t1",
    name: "Onboarding runbook",
    slug: "runbook",
    resourceType: "table",
    relationship: "context",
    note: null,
  },
];

const on = () => ({
  edit: vi.fn(),
  archive: vi.fn(),
  includeProject: vi.fn(),
  removeProject: vi.fn(),
  addResource: vi.fn(),
  removeResource: vi.fn(),
  publishUpdate: vi.fn(),
});

const renderView = (
  over: Partial<Parameters<typeof InitiativeView>[0]> = {},
) => {
  const props = {
    row: detail(),
    updates,
    resources,
    organizationSlug: "acme",
    now: NOW,
    can: { edit: true, manage: true, removeProject: () => true },
    on: on(),
    ...over,
  };
  render(<InitiativeView {...props} />);
  return props;
};

const tile = (label: string) => {
  const found = [...document.querySelectorAll('[data-slot="stat"]')].find(
    (node) => node.firstElementChild?.textContent === label,
  );
  if (!found) throw new Error(`no tile "${label}"`);
  return {
    text: found.textContent ?? "",
    value: found.querySelector('[data-slot="stat-value"]'),
  };
};

const projectRows = () =>
  within(screen.getByRole("table", { name: "Projects" }))
    .getAllByRole("row")
    .slice(1);

describe("initiativeFigures", () => {
  it("reads the four tiles off the initiative's own rollup", () => {
    expect(initiativeFigures(detail())).toEqual({
      projects: share(1, 5),
      milestones: share(2, 7),
      tickets: share(11, 26),
      atRisk: 1,
      active: 3,
    });
  });
});

describe("InitiativeView: the header", () => {
  it("names the initiative, then what it is, how it stands, who owns it, which team, when, and how urgent", () => {
    renderView();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Faster customer onboarding",
      }),
    ).toBeTruthy();
    const header = document.querySelector('[data-slot="work-header"]');
    const text = header?.textContent ?? "";
    expect(text).toContain("Active");
    expect(text).toContain("At risk");
    expect(text).toContain("Ayu Saraswati");
    expect(text).toContain("Platform");
    expect(text).toContain("Dec 31");
    expect(text).toContain("in 35 days");
    expect(text).toContain("High");
    expect(screen.getByText("Edit initiative")).toBeInTheDocument();
  });

  it("an archived initiative says so, drops its countdown, offers restore, and writes nothing", () => {
    const props = renderView({
      row: detail({ archivedAt: "2026-11-20T00:00:00.000Z" }),
    });
    const header = document.querySelector('[data-slot="work-header"]');
    expect(header?.textContent).toContain("Archived");
    expect(header?.textContent).toContain("Dec 31");
    expect(header?.textContent).not.toContain("in 35 days");
    expect(
      screen.getByText("Archived. Restore to make changes."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText("Restore initiative"));
    expect(props.on.archive).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Edit initiative")).toBeNull();
    expect(screen.queryByText("Include project")).toBeNull();
    expect(screen.queryByText("Publish update")).toBeNull();
    // the fourth tile counts projects instead of ringing an alarm
    expect(tile("Projects").text).toContain("3 active · 2 finished");
  });

  it("hides every way of writing from a viewer who may only look", () => {
    renderView({
      can: { edit: false, manage: false, removeProject: () => false },
    });
    for (const word of [
      "Edit initiative",
      "Include project",
      "Link resource",
    ]) {
      expect(screen.queryByText(word)).toBeNull();
    }
    fireEvent.click(screen.getByRole("tab", { name: /^Updates/ }));
    expect(screen.queryByText("Publish update")).toBeNull();
  });
});

describe("InitiativeView: the tiles", () => {
  it("shows four tiles that each come from the rollup", () => {
    renderView();
    expect(tile("Projects completed").text).toBe("Projects completed20%1 of 5");
    expect(tile("Milestones complete").text).toBe(
      "Milestones complete29%2 of 7",
    );
    expect(tile("Tickets done").text).toBe("Tickets done42%11 of 26");
    const atRisk = tile("Projects at risk");
    expect(atRisk.text).toContain("Projects at risk1of 3 active · 33%");
    expect(atRisk.value).toHaveClass("text-tone-amber");
  });
});

describe("InitiativeView: the overview", () => {
  it("lists every project in one line, each opening its page", () => {
    renderView();
    const rows = projectRows();
    expect(rows).toHaveLength(5);
    // a project's link carries its second line in its name
    expect(
      within(rows[0]).getByRole("link", { name: /^Installer pilot/ }),
    ).toHaveAttribute(
      "href",
      `${projectRoute}?organizationSlug=acme&projectSlug=installer-pilot`,
    );
    // the second line says where its milestones stand, and what is overdue in red
    expect(rows[0].textContent).toContain("0 of 3 milestones");
    expect(within(rows[0]).getByText("1 overdue")).toHaveClass("text-tone-red");
    expect(rows[1].textContent).toContain("1 of 3 milestones");
    expect(rows[1].textContent).not.toContain("overdue");
    // nothing to count says what is empty, and what is left unassigned
    expect(rows[2].textContent).toContain("No milestones · 2 unassigned");
    // finished and archived rows carry no health and no countdown
    expect(rows[3].textContent).toContain("1 of 1 milestone");
    expect(rows[3].textContent).toContain("Nov 10");
    expect(rows[3].textContent).not.toContain("in ");
    expect(rows[4].textContent).toContain("Archived");
    expect(within(rows[4]).queryByRole("img", { name: "On track" })).toBeNull();
  });

  it("nests a project's milestones under it when opened, and lists the rest's open ones apart", () => {
    renderView();
    // closed: every open milestone of every project is listed apart, soonest first
    const other = () =>
      screen.getByRole("table", { name: "Other open milestones" });
    const apart = () => within(other()).getAllByRole("row").slice(1);
    expect(
      screen.getByText("Other open milestones").nextSibling?.textContent,
    ).toBe("5");
    expect(
      apart().map((row) => within(row).getAllByRole("link")[0].textContent),
    ).toEqual([
      "Signed Windows binaries",
      "Pilot install at 5 sites",
      "First five installs",
      "Pilot report",
      "GA",
    ]);
    // a closed row's chevron points right, an open one down, as in the approved set
    expect(
      screen.getByRole("button", { name: "Show Installer pilot's milestones" }),
    ).not.toHaveClass("rotate-90");
    // open the pilot: its three milestones move under its row
    fireEvent.click(
      screen.getByRole("button", { name: "Show Installer pilot's milestones" }),
    );
    expect(
      screen.getByRole("button", { name: "Hide Installer pilot's milestones" }),
    ).toHaveClass("rotate-90");
    const rows = projectRows();
    // each row's first link: a project's name (its second line is read apart), or a milestone's name
    expect(
      rows.map(
        (row) =>
          within(row).getAllByRole("link")[0]?.querySelector(".truncate")
            ?.textContent,
      ),
    ).toEqual([
      "Installer pilot",
      "Signed Windows binaries",
      "Pilot install at 5 sites",
      "Pilot report",
      "Setup wizard",
      "Onboarding checklist",
      "Email sequencing",
      "Legacy setup guide",
    ]);
    // overdue first there too
    expect(within(rows[1]).getByText("8 days overdue")).toHaveClass(
      "text-tone-red",
    );
    expect(within(rows[1]).getByText("1 of 3")).toBeInTheDocument();
    expect(
      screen.getByText("Other open milestones").nextSibling?.textContent,
    ).toBe("2");
    expect(
      within(other())
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["First five installs", "Setup wizard", "GA", "Setup wizard"]);
    fireEvent.click(
      screen.getByRole("button", { name: "Hide Installer pilot's milestones" }),
    );
    expect(projectRows()).toHaveLength(5);
  });

  it("offers the ways of changing it, to those who may", () => {
    const props = renderView();
    fireEvent.click(screen.getByText("Include project"));
    expect(props.on.includeProject).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("Link resource"));
    expect(props.on.addResource).toHaveBeenCalledTimes(1);
  });

  it("keeps the objective, the latest updates and the linked resources at the side", () => {
    renderView();
    const rail = screen.getByRole("complementary", {
      name: "About this initiative",
    });
    expect(
      within(rail).getByText(
        "Reduce the time it takes a new customer to get set up.",
      ),
    ).toBeInTheDocument();
    expect(
      within(rail).getByText("Median setup below one day"),
    ).toBeInTheDocument();
    expect(within(rail).getAllByRole("listitem")).toHaveLength(3 + 1);
    const link = within(rail).getByRole("link", {
      name: /^Onboarding runbook/,
    });
    expect(link.getAttribute("href")).toContain("tableId=runbook");
    expect(within(rail).getByText("Table · Work")).toBeInTheDocument(); // S1: "Context" reads "Work"
  });
});

describe("InitiativeView: the tabs", () => {
  it("draws the timeline against the months it crosses, with today marked", () => {
    renderView({
      row: detail({
        projects: [
          ...detail().projects,
          // holds nothing that counts: its dates are said, and no "0 of 0"
          {
            ...pilot,
            id: "p6",
            slug: "scheduling",
            name: "Scheduling rebuild",
            progress: share(0, 0),
            milestones: [],
          },
        ],
      }),
    });
    fireEvent.click(screen.getByRole("tab", { name: "Timeline" }));
    const chart = screen.getByTestId("work-timeline");
    const text = chart.textContent ?? "";
    for (const month of ["November", "December", "January"]) {
      expect(text).toContain(month);
    }
    expect(text).toContain("Today");
    // six lanes: one per project, with what each one's dates say
    const lanes = within(chart).getAllByRole("listitem");
    expect(lanes).toHaveLength(6);
    expect(lanes[0].textContent).toContain("Nov 10 – Dec 19 · 3 of 10");
    expect(lanes[2].textContent).toContain("Due Dec 5 · 0 of 2");
    expect(lanes[4].textContent).toContain("No start or target date");
    expect(lanes[5].textContent).toContain("Nov 10 – Dec 19");
    expect(text).not.toContain("0 of 0");
    // the milestones table under it
    const table = screen.getByRole("table", { name: "Milestones" });
    expect(within(table).getAllByRole("row").slice(1)).toHaveLength(7);
  });

  it("shows one stream of updates, each saying what it is on", () => {
    const props = renderView();
    fireEvent.click(screen.getByRole("tab", { name: /^Updates/ }));
    const stream = screen.getByRole("list", { name: "Recent updates" });
    const cards = within(stream).getAllByRole("listitem");
    expect(cards).toHaveLength(3);
    expect(cards[0].textContent).toContain("Setup wizard");
    expect(cards[0].textContent).toContain("on");
    expect(
      within(cards[0]).getByRole("link", { name: "Setup wizard" }),
    ).toHaveAttribute(
      "href",
      `${projectRoute}?organizationSlug=acme&projectSlug=setup-wizard`,
    );
    expect(
      within(cards[1]).getByRole("link", {
        name: "Faster customer onboarding",
      }),
    ).toHaveAttribute(
      "href",
      `${detailRoute}?organizationSlug=acme&initiativeSlug=onboarding`,
    );
    fireEvent.click(screen.getByText("Publish update"));
    expect(props.on.publishUpdate).toHaveBeenCalledTimes(1);
  });
});

describe("InitiativeView: a phone", () => {
  it("stacks each project, with names that are full-size targets", () => {
    viewport.mobile = true;
    renderView();
    expect(screen.queryByRole("table", { name: "Projects" })).toBeNull();
    const list = screen.getByRole("list", { name: "Projects" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(5);
    for (const item of items) {
      const name = within(item).getAllByRole("link")[0];
      expect(name.className).toContain("min-h-11");
    }
    expect(items[0].textContent).toContain("0 of 3 milestones");
    expect(items[0].textContent).toContain("1 overdue");
  });
});
