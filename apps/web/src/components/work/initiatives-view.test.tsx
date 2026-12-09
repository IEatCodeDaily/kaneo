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

import {
  type InitiativeRow,
  InitiativesBarActions,
  InitiativesView,
  listFigures,
} from "./initiatives-view";

afterEach(() => {
  cleanup();
  viewport.mobile = false;
});

const share = (completed: number, eligible: number) => ({
  completed,
  eligible,
  percent: eligible === 0 ? null : (completed / eligible) * 100,
});
const rollup = (
  total: number,
  completed: number,
  tickets: [number, number],
  milestones: [number, number],
): InitiativeRow["rollup"] => ({
  total,
  completed,
  tickets: share(...tickets),
  milestones: { completed: milestones[0], total: milestones[1] },
});

const row = (over: Partial<InitiativeRow>): InitiativeRow => ({
  id: "i1",
  name: "Faster customer onboarding",
  slug: "onboarding",
  objective: "Reduce the time it takes a new customer to get set up.",
  status: "active",
  archivedAt: null,
  ownerName: "Ayu Saraswati",
  targetDate: "2026-12-31",
  latestUpdate: { health: "at-risk" },
  rollup: rollup(5, 1, [11, 26], [2, 7]),
  ...over,
});

const rows: InitiativeRow[] = [
  row({}),
  row({
    id: "i2",
    name: "Installer self-service",
    slug: "self-service",
    targetDate: "2026-11-20",
    latestUpdate: { health: "on-track" },
    rollup: rollup(5, 3, [7, 12], [1, 3]),
  }),
  row({
    id: "i3",
    name: "Field data sync",
    slug: "field-sync",
    status: "planned",
    targetDate: null,
    latestUpdate: null,
    ownerName: null,
    rollup: rollup(0, 0, [0, 0], [0, 0]),
  }),
  row({
    id: "i4",
    name: "Team workspace refresh",
    slug: "refresh",
    status: "completed",
    targetDate: "2026-11-10",
    latestUpdate: { health: "on-track" },
    rollup: rollup(5, 5, [8, 8], [3, 3]),
  }),
];

// 26 November 2026, 14:00 local
const now = new Date(2026, 10, 26, 14);

function renderView(over: Partial<Parameters<typeof InitiativesView>[0]> = {}) {
  return render(
    <InitiativesView
      rows={rows}
      organizationSlug="acme"
      archived={false}
      onToggleArchived={() => {}}
      canCreate={false}
      canUpdate={false}
      now={now}
      {...over}
    />,
  );
}

describe("listFigures", () => {
  it("counts the states, sums what the rows hold, and counts only active initiatives at risk", () => {
    const figures = listFigures(rows);
    expect(figures).toMatchObject({
      active: 2,
      planned: 1,
      completed: 1,
      canceled: 0,
      archived: 0,
      projects: { completed: 9, eligible: 15 },
      tickets: { completed: 26, eligible: 46 },
      atRisk: 1,
    });
    expect(figures.projects.percent).toBe(60);
    expect(figures.tickets.percent).toBeCloseTo(56.5, 1);
  });

  it("calls an archived row archived, whatever its status", () => {
    const figures = listFigures([
      row({ archivedAt: "2026-11-01T00:00:00.000Z", status: "active" }),
    ]);
    expect(figures.archived).toBe(1);
    expect(figures.active).toBe(0);
    expect(figures.atRisk).toBe(0);
  });
});

describe("InitiativesView", () => {
  // S2 (KFL-423, replaces the pin's tile tests, lines 154 and 183): no band of
  // figures on any page (spec W13/D9, NOTES.md:60); the count stays above the
  // list, in the section bar. Fails today because the page draws a WorkStats strip
  // (initiatives-view.tsx:190-242) with four tiles.
  it("draws no tiles and keeps the count above the list", () => {
    const { container } = renderView();
    expect(container.querySelector('[data-slot="work-stats"]')).toBeNull();
    expect(container.querySelector('[data-slot="stat"]')).toBeNull();
    expect(container.querySelector('[data-slot="stat-segment"]')).toBeNull();
    expect(screen.queryByText("Projects completed")).toBeNull();
    expect(screen.queryByText("At risk or off track")).toBeNull();
    const heads = container.querySelectorAll('[data-slot="work-section"]');
    expect(heads).toHaveLength(1);
    expect(heads[0].textContent).toBe("Initiatives4");
    // the bar stands above the list it counts
    const table = screen.getByRole("table", { name: "Initiatives" });
    expect(
      heads[0].compareDocumentPosition(table) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("the count above the list equals the rows drawn", () => {
    const { container } = renderView();
    const section = container.querySelector(
      '[data-slot="work-section"]',
    ) as HTMLElement;
    expect(within(section).getAllByText("4")).toHaveLength(1);
    expect(screen.getAllByRole("row")).toHaveLength(5);
  });

  it("a row links its name to the initiative and shows every fact the list promises", () => {
    renderView();
    const first = screen.getAllByRole("row")[1] as HTMLElement;
    const link = within(first).getByRole("link");
    expect(link.getAttribute("href")).toContain("initiativeSlug=onboarding");
    expect(within(first).getByText("Active")).toBeInTheDocument();
    expect(within(first).getByText("At risk")).toHaveClass("text-tone-amber");
    expect(within(first).getByText("1 of 5")).toBeInTheDocument();
    expect(within(first).getByText("2 of 7")).toBeInTheDocument();
    expect(within(first).getByText("11 of 26")).toBeInTheDocument();
    expect(within(first).getByText("Ayu Saraswati")).toBeInTheDocument();
    expect(within(first).getByText("Dec 31")).toBeInTheDocument();
    expect(within(first).getByText("in 35 days")).toBeInTheDocument();
    expect(within(first).getByText("· 42%")).toBeInTheDocument();
  });

  it("open work past its target is red, and finished work is not", () => {
    renderView();
    const overdue = screen.getAllByRole("row")[2] as HTMLElement;
    expect(within(overdue).getByText("6 days overdue")).toHaveClass(
      "text-tone-red",
    );
    const finished = screen.getAllByRole("row")[4] as HTMLElement;
    expect(within(finished).getByText("Completed")).toBeInTheDocument();
    expect(within(finished).getByText("—")).toBeInTheDocument();
    expect(finished.querySelector(".text-tone-red")).toBeNull();
    expect(within(finished).queryByText(/overdue/)).toBeNull();
  });

  it("a row with nothing to count shows a dash, never 0 of 0", () => {
    renderView();
    const empty = screen.getAllByRole("row")[3] as HTMLElement;
    expect(empty.textContent).not.toContain("0 of 0");
    expect(within(empty).getAllByText("—")).toHaveLength(4);
  });

  it("an archived row carries no health and nothing red", () => {
    renderView({
      archived: true,
      rows: [
        row({
          archivedAt: "2026-11-01T00:00:00.000Z",
          targetDate: "2026-10-01",
        }),
      ],
    });
    expect(screen.getByText("Archived")).toBeInTheDocument();
    expect(screen.queryByText("At risk")).toBeNull();
    expect(screen.queryByText("35 days overdue")).toBeNull();
    // S2: the "1 archived" caption belonged to the tile; the Archived count is
    // the head the next test pins
  });

  // S2 (KFL-423): archived work sits under its own head, "Archived · N" (spec
  // W29, home.html:245); fails today because archived rows are mixed into the one
  // list under one count (initiatives-view.tsx:243-299).
  it("with archived on, archived initiatives sit under an Archived count", () => {
    const live = row({});
    const retired = row({
      id: "i9",
      name: "Data retention policy",
      slug: "retention",
      status: "completed",
      archivedAt: "2026-11-11T00:00:00.000Z",
      targetDate: "2026-11-06",
      latestUpdate: null,
    });
    const { container } = renderView({
      archived: true,
      rows: [live, retired],
    });
    const heads = [
      ...container.querySelectorAll('[data-slot="work-section"]'),
    ] as HTMLElement[];
    expect(heads).toHaveLength(2);
    // the first head counts the live ones only; the second is the archived count
    expect(heads[0].textContent).toBe("Initiatives1");
    expect(heads[1].textContent).toMatch(/^Archived\D*1\D*$/);
    const live1 = screen.getByRole("link", {
      name: /Faster customer onboarding/,
    });
    const old = screen.getByRole("link", { name: /Data retention policy/ });
    const follows = (first: Element, second: Element) =>
      Boolean(
        first.compareDocumentPosition(second) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      );
    expect(follows(heads[0], live1)).toBe(true);
    expect(follows(live1, heads[1])).toBe(true);
    expect(follows(heads[1], old)).toBe(true);
  });

  it("with archived off there is no Archived head", () => {
    const { container } = renderView();
    expect(
      container.querySelectorAll('[data-slot="work-section"]'),
    ).toHaveLength(1);
    expect(screen.queryByText(/^Archived/)).toBeNull();
  });

  it("an empty list says so, and draws no tiles", () => {
    renderView({ rows: [] });
    expect(screen.getByText("No initiatives yet")).toBeInTheDocument();
    expect(screen.queryByText("Projects completed")).toBeNull();
  });

  // S2 (KFL-423): the page's ways of writing are the top bar's (spec W2,
  // home.html:97-104); fails today because the toggle and New initiative are the
  // header's `actions` under the title (initiatives-view.tsx:164-185) and
  // InitiativesBarActions does not exist.
  it("the Include archived toggle and New initiative are in the top bar, not under the title", () => {
    const { container } = renderView({ canCreate: true });
    const header = container.querySelector('[data-slot="work-header"]');
    expect(header).toBeTruthy();
    expect(within(container).queryByText("Include archived")).toBeNull();
    expect(within(container).queryByText("New initiative")).toBeNull();
    expect(header?.querySelector("button")).toBeNull();

    const toggle = vi.fn();
    const create = vi.fn();
    const bar = render(
      <InitiativesBarActions
        archived={false}
        onToggleArchived={toggle}
        canCreate
        onCreate={create}
      />,
    );
    const button = within(bar.container)
      .getByText("Include archived")
      .closest("button");
    expect(button).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(button as HTMLElement);
    expect(toggle).toHaveBeenCalledTimes(1);
    fireEvent.click(within(bar.container).getByText("New initiative"));
    expect(create).toHaveBeenCalledTimes(1);
    bar.rerender(
      <InitiativesBarActions
        archived
        onToggleArchived={toggle}
        canCreate={false}
        onCreate={create}
      />,
    );
    expect(within(bar.container).queryByText("New initiative")).toBeNull();
    expect(
      within(bar.container).getByText("Include archived").closest("button"),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("a phone stacks each row and keeps every fact", () => {
    viewport.mobile = true;
    const { container } = renderView();
    expect(screen.queryByRole("table")).toBeNull();
    const items = container.querySelectorAll("li");
    expect(items).toHaveLength(4);
    const first = within(items[0] as HTMLElement);
    expect(first.getByRole("link").getAttribute("href")).toContain(
      "initiativeSlug=onboarding",
    );
    expect(first.getByText("Active")).toBeInTheDocument();
    expect(first.getByText("At risk")).toHaveClass("text-tone-amber");
    expect(first.getByText("1 of 5 projects")).toBeInTheDocument();
    expect(first.getByText("2 of 7 milestones")).toBeInTheDocument();
    expect(first.getByText("11 of 26 tickets")).toBeInTheDocument();
    expect(
      first.getByText("Reduce the time it takes a new customer to get set up."),
    ).toBeInTheDocument();
    expect(first.getByText("Ayu Saraswati")).toBeInTheDocument();
    expect(first.getByText("in 35 days")).toBeInTheDocument();
  });

  it("on a phone a single thing is one: 1 of 1 milestone", () => {
    viewport.mobile = true;
    renderView({
      rows: [row({ rollup: rollup(1, 0, [1, 1], [0, 1]) })],
    });
    expect(screen.getByText("1 of 1 ticket")).toBeInTheDocument();
    expect(screen.getByText("0 of 1 milestone")).toBeInTheDocument();
  });

  it("on a phone a row that holds nothing says what is empty, never 0 of 0", () => {
    viewport.mobile = true;
    renderView({
      rows: [
        row({
          status: "planned",
          latestUpdate: null,
          targetDate: null,
          rollup: rollup(0, 0, [0, 0], [0, 0]),
        }),
      ],
    });
    expect(screen.getByText("No projects")).toBeInTheDocument();
    expect(screen.getByText("No milestones")).toBeInTheDocument();
    expect(screen.getByText("No tickets")).toBeInTheDocument();
    expect(screen.queryByText(/0 of 0/)).toBeNull();
  });
});
