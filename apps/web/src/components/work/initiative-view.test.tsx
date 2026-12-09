import "@/test/no-animations";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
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
    children,
    ...rest
  }: {
    to: string;
    params?: Record<string, string>;
    children?: ReactNode;
  } & ComponentProps<"a">) => (
    <a
      {...rest}
      href={`${to}?${Object.entries(params ?? {})
        .map(([key, value]) => `${key}=${value}`)
        .join("&")}`}
    >
      {children}
    </a>
  ),
}));

// S2 (KFL-423): each project card owns one useMilestoneActions (spec risks:
// one hook per card); its writes are stood in so a card's milestone menu can be read
const milestoneOn = vi.hoisted(() => ({
  editMilestone: vi.fn(),
  completeMilestone: vi.fn(),
  reopenMilestone: vi.fn(),
  deleteMilestone: vi.fn(),
  addMilestone: vi.fn(),
}));
vi.mock("./use-milestone-actions", () => ({
  useMilestoneActions: () => ({ on: milestoneOn, dialogs: null }),
}));

import {
  InitiativeBarActions,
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

// a card is an article named by its project's link
const cardOf = (name: string) =>
  screen
    .getAllByRole("article")
    .find((card) => within(card).queryByRole("link", { name })) as HTMLElement;
// a one-line paragraph, found by what it says whole
const line = (text: string) =>
  screen.getByText(
    (_, node) =>
      node?.tagName === "P" &&
      node.textContent?.replace(/\s+/g, " ").trim() === text,
  );
const four = [pilot, wizard, checklist, sequencing];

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
  // S2 (KFL-423, replaces the pin's header test, line 311): the name, then what it
  // is, in ONE verdict line (spec W6/W12, initiative.html:110-114). The team and
  // the priority are not on the mock's verdict line. Fails today because the
  // header is a row of icon properties (initiative-view.tsx:340-358), not a
  // WorkVerdict, and "Edit initiative" still sits in it (368).
  it("names the initiative, then one verdict line: how it stands, when, who owns it, how it is reported", () => {
    renderView();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Faster customer onboarding",
      }),
    ).toBeTruthy();
    const header = document.querySelector('[data-slot="work-header"]');
    const verdict = header?.querySelectorAll('[data-slot="work-verdict"]');
    expect(verdict).toHaveLength(1);
    const text = verdict?.[0].textContent ?? "";
    expect(text).toContain("Active");
    expect(text).toContain("Dec 31");
    expect(text).toContain("in 35 days");
    expect(text).toContain("Ayu Saraswati");
    expect(text).toContain("At risk");
    // the way of writing is in the top bar, not under the title
    expect(header?.textContent).not.toContain("Edit initiative");
  });

  // S2 (KFL-423): the Brief's head (spec W12, initiative.html:3-9, NOTES.md:25-26):
  // the objective is the first content at 24px, then one verdict line, then one
  // sentence of progress; no tiles. Fails today because the objective is a rail
  // paragraph (initiative-view.tsx:640-650), the page's four tiles stand under the
  // header (207-269), and no sentence exists.
  it("the Brief puts the objective first at 24px, then one verdict line, then one sentence of progress", () => {
    const { container } = render(
      <InitiativeView
        row={detail({
          rollup: {
            total: 5,
            completed: 1,
            active: 3,
            atRisk: 1,
            tickets: share(6, 12),
            milestones: { completed: 0, total: 6 },
          },
        })}
        updates={updates}
        resources={resources}
        organizationSlug="acme"
        now={NOW}
        can={{ edit: true, manage: true, removeProject: () => true }}
        on={on()}
      />,
    );
    expect(container.querySelector('[data-slot="work-stats"]')).toBeNull();
    expect(container.querySelector('[data-slot="stat"]')).toBeNull();
    const title = screen.getByRole("heading", { level: 1 });
    // the title is 20px; the objective is the one text-2xl on the page
    expect(title).toHaveClass("text-xl");
    const big = container.querySelectorAll(".text-2xl");
    expect(big).toHaveLength(1);
    const objective = big[0] as HTMLElement;
    expect(objective).toHaveTextContent(
      "Reduce the time it takes a new customer to get set up.",
    );
    const verdict = document.querySelector('[data-slot="work-verdict"]');
    const sentence = line("6 of 12 tickets done · 0 of 6 milestones complete");
    // in reading order: title, objective, verdict, progress
    const precedes = (first: Element | null, second: Element | null) =>
      Boolean(
        first &&
          second &&
          first.compareDocumentPosition(second) &
            Node.DOCUMENT_POSITION_FOLLOWING,
      );
    expect(precedes(title, objective)).toBe(true);
    expect(precedes(objective, verdict)).toBe(true);
    expect(precedes(verdict, sentence)).toBe(true);
  });

  it("says one ticket and one milestone in the singular", () => {
    renderView({
      row: detail({
        rollup: {
          total: 1,
          completed: 0,
          active: 1,
          atRisk: 0,
          tickets: share(1, 1),
          milestones: { completed: 1, total: 1 },
        },
      }),
    });
    line("1 of 1 ticket done · 1 of 1 milestone complete");
  });

  // S2 (KFL-423, replaces the pin's archived test, line 331): the restore is in the
  // top bar (harness "restore in the top bar"), and the fourth tile is gone.
  // Fails today because "Restore initiative" is drawn in the header
  // (initiative-view.tsx:368-371) and the tiles stand.
  it("an archived initiative says so, drops its countdown, and the view itself writes nothing", () => {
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
    expect(screen.queryByText("Restore initiative")).toBeNull();
    expect(screen.queryByText("Edit initiative")).toBeNull();
    expect(screen.queryByText("Include project")).toBeNull();
    expect(screen.queryByText("Link resource")).toBeNull();
    expect(screen.queryByText("Publish update")).toBeNull();
    expect(document.querySelector('[data-slot="work-stats"]')).toBeNull();
    expect(props.on.archive).not.toHaveBeenCalled();
  });

  // S2 (KFL-423): the initiative's ways of writing are the top bar's (spec W2,
  // initiative.html:99-108): Edit initiative and Publish update, then a More menu
  // with Include project, Link resource and Archive initiative; an archived one
  // offers Restore alone, to those who manage it. Fails today because
  // InitiativeBarActions does not exist.
  it("the top bar offers Edit, Publish update and a More menu to those who may, and Restore for an archived one", () => {
    const handlers = on();
    const view = render(
      <InitiativeBarActions
        row={detail()}
        can={{ edit: true, manage: true, removeProject: () => true }}
        on={handlers}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit initiative" }));
    expect(handlers.edit).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Publish update" }));
    expect(handlers.publishUpdate).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Include project" }));
    expect(handlers.includeProject).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Link resource" }));
    expect(handlers.addResource).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Archive initiative" }),
    );
    expect(handlers.archive).toHaveBeenCalledTimes(1);
    view.unmount();

    const archived = on();
    render(
      <InitiativeBarActions
        row={detail({ archivedAt: "2026-11-20T00:00:00.000Z" })}
        can={{ edit: true, manage: true, removeProject: () => true }}
        on={archived}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Restore initiative" }));
    expect(archived.archive).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("button", { name: "Edit initiative" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Publish update" })).toBeNull();
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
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
    const { container } = render(
      <InitiativeBarActions
        row={detail()}
        can={{ edit: false, manage: false, removeProject: () => false }}
        on={on()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
    // and no card offers a milestone menu
    expect(screen.queryByRole("button", { name: /^Actions for/ })).toBeNull();
  });
});

describe("InitiativeView: the overview", () => {
  // S2 (KFL-423, replaces the pin's table test, line 382): the projects are cards
  // by stage (spec W15, initiative.html:146-194), each card's name opening its
  // page. Fails today because the projects are one table named "Projects"
  // (initiative-view.tsx:538-580), not articles.
  it("lists every project as a card, its name opening its page", () => {
    renderView({ row: detail({ projects: four }) });
    expect(screen.queryByRole("table", { name: "Projects" })).toBeNull();
    expect(screen.getAllByRole("article")).toHaveLength(4);
    expect(
      within(cardOf("Installer pilot")).getByRole("link", {
        name: "Installer pilot",
      }),
    ).toHaveAttribute(
      "href",
      `${projectRoute}?organizationSlug=acme&projectSlug=installer-pilot`,
    );
    // a project with nothing to count says so, never 0 of 0
    expect(cardOf("Onboarding checklist").textContent).toContain(
      "No milestones",
    );
    expect(document.body.textContent).not.toContain("0 of 0");
  });

  // S2 (KFL-423): finished and archived work is history: no health, no countdown
  // (spec §3 "Finished / archived work carries no countdown and nothing red").
  it("an archived project's card says Archived, with no health and no countdown", () => {
    renderView({ row: detail({ projects: [legacy] }) });
    const card = cardOf("Legacy setup guide");
    expect(within(card).getByRole("img", { name: "Archived" })).toBeTruthy();
    expect(within(card).queryByRole("img", { name: "On track" })).toBeNull();
    expect(card.textContent).not.toMatch(/\bin \d+ days?\b|overdue/);
  });

  // S2 (KFL-423, replaces the pin's nesting test, line 408): the cards replace the
  // open-one-row toggles and the "Other open milestones" table; each card carries
  // its own. NOTE for the chair: spec §3 freezes "a toggle named Show/Hide N
  // things" (initiative-view.test.tsx:408) while W15 removes the project toggles;
  // the project page's toggle (project-view.test.tsx:327) is untouched.
  it("groups projects by stage as cards, each with its summary, verdict, Next up link and other open milestones", () => {
    renderView({ row: detail({ projects: four }) });
    // Started 3, Completed 1, and the empty Planned is one line
    const started = screen.getByRole("region", { name: "Started" });
    expect(
      within(started).getByRole("heading", { level: 3 }).textContent,
    ).toMatch(/^Started\s*3$/);
    expect(within(started).getAllByRole("article")).toHaveLength(3);
    const completed = screen.getByRole("region", { name: "Completed" });
    expect(
      within(completed).getByRole("heading", { level: 3 }).textContent,
    ).toMatch(/^Completed\s*1$/);
    expect(within(completed).getAllByRole("article")).toHaveLength(1);
    line("Planned 0 · No planned projects");

    const card = within(cardOf("Installer pilot"));
    // its summary
    expect(card.getByText("Three installers, unaided")).toBeInTheDocument();
    // one verdict line: state, target, how it is reported
    const verdict = within(
      cardOf("Installer pilot").querySelector(
        '[data-slot="work-verdict"]',
      ) as HTMLElement,
    );
    expect(verdict.getByRole("img", { name: "Started" })).toBeTruthy();
    expect(verdict.getByRole("img", { name: "At risk" })).toBeTruthy();
    expect(verdict.getByText("Dec 19")).toBeTruthy();
    // the earliest open milestone is its Next up, named, and a link
    expect(cardOf("Installer pilot").textContent).toContain(
      "Next up: Signed Windows binaries",
    );
    expect(
      card.getByRole("link", { name: /^Signed Windows binaries/ }),
    ).toBeTruthy();
    // the other open milestones, with how many of how many
    expect(card.getByText("Other open milestones")).toBeInTheDocument();
    expect(cardOf("Installer pilot").textContent).toContain("2 of 3");
    expect(card.getByText("Pilot install at 5 sites")).toBeInTheDocument();
    expect(card.getByText("Pilot report")).toBeInTheDocument();
    // a project with no milestone has no Next up
    expect(cardOf("Onboarding checklist").textContent).not.toContain("Next up");
  });

  // S2 (KFL-423): a milestone row inside a card carries the project page's menu
  // (spec W15/W21: useMilestoneActions per card). Fails today because no
  // milestone row outside the project page has a menu (initiative-view.tsx:805-870).
  it("a card's milestone menu offers Edit, Complete or Reopen, Delete, to those who may edit", () => {
    renderView({ row: detail({ projects: four }) });
    const card = within(cardOf("Installer pilot"));
    fireEvent.click(
      card.getByRole("button", {
        name: "Actions for Pilot install at 5 sites",
      }),
    );
    expect(
      screen.getByRole("menuitem", { name: "Edit milestone" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { name: "Delete milestone" }),
    ).toBeInTheDocument();
    // an open milestone completes; it does not reopen
    expect(screen.queryByRole("menuitem", { name: "Reopen" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Complete" }));
    expect(milestoneOn.completeMilestone).toHaveBeenCalledWith(
      expect.objectContaining({ id: "m2" }),
    );
    fireEvent.click(
      card.getByRole("button", {
        name: "Actions for Pilot install at 5 sites",
      }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete milestone" }));
    expect(milestoneOn.deleteMilestone).toHaveBeenCalledWith(
      expect.objectContaining({ id: "m2" }),
    );
  });

  it("a card's own menu opens the project or removes it, to those who may", () => {
    const props = renderView({ row: detail({ projects: four }) });
    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Installer pilot" }),
    );
    expect(screen.getByRole("menuitem", { name: "Open" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove" }));
    expect(props.on.removeProject).toHaveBeenCalledWith(
      expect.objectContaining({ id: "p1" }),
    );
  });

  it("offers the ways of changing it, to those who may", () => {
    const props = renderView();
    fireEvent.click(screen.getByText("Include project"));
    expect(props.on.includeProject).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("Link resource"));
    expect(props.on.addResource).toHaveBeenCalledTimes(1);
  });

  // S2 (KFL-423): the latest update stands open and the earlier ones fold
  // (spec W14, initiative.html:121-127). Fails today because the rail lists three
  // update rows with no fold (initiative-view.tsx:658-671).
  it("the latest update stands open and the earlier ones fold", () => {
    renderView();
    const panel = within(screen.getByRole("region", { name: "Latest update" }));
    // the latest, whole, in view
    expect(panel.getByText("Wizard rewrite is in staging.")).toBeVisible();
    // the two before it are behind a fold that says how many
    const earlier =
      "The pilot is live, but median setup still takes five days.";
    expect(panel.getByText(earlier)).not.toBeVisible();
    expect(
      panel.getByText("Signed binaries still fail on Windows 11."),
    ).not.toBeVisible();
    const fold = panel.getByText("Earlier updates · 2");
    expect(fold.closest("summary")).toBeTruthy();
    fireEvent.click(fold);
    expect(panel.getByText(earlier)).toBeVisible();
    expect(
      panel.getByText("Signed binaries still fail on Windows 11."),
    ).toBeVisible();
  });

  it("with one update there is nothing to fold", () => {
    renderView({ updates: updates.slice(0, 1) });
    expect(screen.queryByText(/^Earlier update/)).toBeNull();
  });

  // S2 (KFL-423, replaces the pin's rail test, line 482): Success criteria, Latest
  // update and Resources are panels; Resources carries Link resource for those who
  // may (spec W14, initiative.html:117-144,196-199). Fails today because they
  // live in <aside aria-label="About this initiative"> (initiative-view.tsx:640-699).
  it("Success criteria, Latest update and Resources sit as panels, Resources with Link resource for those who may", () => {
    renderView();
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(
      within(
        screen.getByRole("region", { name: "Success criteria" }),
      ).getByText("Median setup below one day"),
    ).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Latest update" })).toBeTruthy();
    const panel = within(screen.getByRole("region", { name: "Resources" }));
    const link = panel.getByRole("link", { name: /^Onboarding runbook/ });
    expect(link.getAttribute("href")).toContain("tableId=runbook");
    expect(panel.getByText("Table · Work")).toBeInTheDocument(); // S1: "Context" reads "Work"
    expect(panel.getByRole("button", { name: "Link resource" })).toBeTruthy();
  });

  it("a viewer who may only look sees the Resources panel without Link resource", () => {
    renderView({
      can: { edit: false, manage: false, removeProject: () => false },
    });
    const panel = within(screen.getByRole("region", { name: "Resources" }));
    expect(
      panel.getByRole("link", { name: /^Onboarding runbook/ }),
    ).toBeTruthy();
    expect(panel.queryByRole("button", { name: "Link resource" })).toBeNull();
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
  // S2 (KFL-423, replaces the pin's phone test, line 570): the cards stack, and a
  // project's name is a full-size target (initiative.html:100, .pcard .pt a at 44px).
  // Fails today because the phone draws a list named "Projects"
  // (initiative-view.tsx:920-1010), not cards.
  it("stacks each project as a card, with names that are full-size targets", () => {
    viewport.mobile = true;
    renderView({ row: detail({ projects: four }) });
    expect(screen.queryByRole("list", { name: "Projects" })).toBeNull();
    const cards = screen.getAllByRole("article");
    expect(cards).toHaveLength(4);
    for (const card of cards) {
      const name = within(card).getAllByRole("link")[0];
      expect(name.className).toContain("min-h-11");
    }
    expect(cards[0].textContent).toContain("Next up: Signed Windows binaries");
  });
});
