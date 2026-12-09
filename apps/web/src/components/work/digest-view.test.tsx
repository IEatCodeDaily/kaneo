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

import { type DigestRow, DigestView, digestFigures } from "./digest-view";
import type { UpdateRow } from "./update-card";
import { detailRoute, projectRoute } from "./work-routes";

afterEach(() => {
  cleanup();
  viewport.mobile = false;
});

// the day the approved set was drawn for
const NOW = new Date("2026-11-26T09:00:00Z");

const row = (over: Partial<DigestRow>): DigestRow => ({
  kind: "initiative",
  id: "i1",
  name: "Billing reconciliation",
  slug: "billing",
  targetDate: "2026-12-15",
  reasons: ["off-track"],
  ...over,
});

const onboarding = {
  id: "i4",
  name: "Faster customer onboarding",
  slug: "onboarding",
};
const rows: DigestRow[] = [
  row({}),
  row({
    kind: "milestone",
    id: "m1",
    name: "Signed Windows binaries",
    slug: "pilot",
    projectName: "Installer pilot",
    targetDate: "2026-11-18",
    reasons: ["overdue"],
    openCount: 2,
  }),
  row({
    kind: "project",
    id: "p1",
    name: "Installer pilot",
    slug: "pilot",
    initiative: onboarding,
    targetDate: "2026-12-19",
    reasons: ["at-risk"],
  }),
  row({ ...onboarding, targetDate: "2026-12-31", reasons: ["at-risk"] }),
  row({
    kind: "milestone",
    id: "m2",
    name: "Pilot install at 5 sites",
    slug: "pilot",
    projectName: "Installer pilot",
    targetDate: "2026-12-02",
    reasons: ["due"],
    openCount: 3,
  }),
  row({
    kind: "project",
    id: "p2",
    name: "Scheduler rebuild",
    slug: "scheduler",
    initiative: null,
    targetDate: "2026-11-22",
    reasons: ["off-track", "overdue"],
  }),
  row({
    id: "i5",
    name: "Partner API access",
    slug: "partner-api",
    targetDate: "2027-03-31",
    reasons: ["no-update"],
  }),
];

const update = (over: Partial<UpdateRow>): UpdateRow => ({
  kind: "project",
  id: "p1",
  name: "Setup wizard",
  slug: "pilot",
  updateId: "u1",
  content:
    "Wizard rewrite is in staging; the first five installs are being watched.",
  health: "on-track",
  createdAt: "2026-11-25T09:00:00Z",
  authorName: "Bimo Prakoso",
  ...over,
});
const updates: UpdateRow[] = Array.from({ length: 7 }, (_, index) =>
  update({ updateId: `u${index}` }),
);

const attentionList = () =>
  screen.getByRole("list", { name: "Needs attention" });
const attentionRows = () => within(attentionList()).getAllByRole("listitem");
// the list's order is the view's decision: a test finds its row by name
const rowNamed = (name: string) =>
  attentionRows().find((listed) =>
    within(listed).queryByRole("link", { name }),
  ) as HTMLElement;

describe("digestFigures", () => {
  it("counts each reason across the rows, and says which kinds are at risk", () => {
    expect(digestFigures(rows)).toEqual({
      attention: 7,
      overdue: 2,
      risk: 4,
      riskInitiatives: 2,
      riskProjects: 2,
      due: 1,
    });
  });

  it("counts nothing when nothing is listed", () => {
    expect(digestFigures([])).toEqual({
      attention: 0,
      overdue: 0,
      risk: 0,
      riskInitiatives: 0,
      riskProjects: 0,
      due: 0,
    });
  });
});

describe("DigestView", () => {
  // S2 (KFL-423, replaces the pin's tile test, line 180): no band of figures on
  // any page (spec W13/D9); the section bar still counts its list. Fails today
  // because the Digest draws a WorkStats strip (digest-view.tsx:152-183).
  it("draws no tiles", () => {
    const { container } = render(
      <DigestView rows={rows} updates={[]} organizationSlug="acme" now={NOW} />,
    );
    expect(container.querySelector('[data-slot="work-stats"]')).toBeNull();
    expect(container.querySelector('[data-slot="stat"]')).toBeNull();
    expect(screen.queryByText("At risk or off track")).toBeNull();
    expect(screen.queryByText("initiatives, projects, milestones")).toBeNull();
    expect(
      document.querySelector('[data-slot="work-section"]')?.textContent,
    ).toBe("Needs attention7");
  });

  it("lists every row under a count that matches, each opening where it leads", () => {
    render(
      <DigestView rows={rows} updates={[]} organizationSlug="acme" now={NOW} />,
    );
    const listed = attentionRows();
    expect(listed).toHaveLength(7);
    // the bar above the list carries the same number as the list has rows
    const section = document.querySelector('[data-slot="work-section"]');
    expect(section?.textContent).toBe("Needs attention7");

    // an initiative opens its page
    expect(
      within(rowNamed("Billing reconciliation")).getByRole("link", {
        name: "Billing reconciliation",
      }),
    ).toHaveAttribute(
      "href",
      `${detailRoute}?organizationSlug=acme&initiativeSlug=billing`,
    );

    // a milestone opens its project, and names both what it is and where it sits
    const binaries = rowNamed("Signed Windows binaries");
    const milestone = within(binaries).getByRole("link", {
      name: "Signed Windows binaries",
    });
    expect(milestone).toHaveAttribute(
      "href",
      `${projectRoute}?organizationSlug=acme&projectSlug=pilot`,
    );
    expect(binaries.textContent).toContain("Milestone · Installer pilot");
    expect(binaries.textContent).toContain("2 open");
    expect(
      within(binaries)
        .getAllByRole("img")
        .map((icon) => icon.getAttribute("aria-label")),
    ).toEqual(["Overdue"]);

    // a project's row names the initiative it sits in
    const pilot = rowNamed("Installer pilot");
    expect(pilot.textContent).toContain("Project · Faster customer onboarding");
    expect(pilot.textContent).not.toContain("open");
    // …and only the kind, when the viewer may not see the initiative
    const scheduler = rowNamed("Scheduler rebuild");
    expect(scheduler.textContent).toContain("Project");
    expect(scheduler.textContent).not.toContain(" · ");

    // every reason, in the order the digest gives them
    expect(
      within(scheduler)
        .getAllByRole("img")
        .map((icon) => icon.getAttribute("aria-label")),
    ).toEqual(["Off track", "Overdue"]);
  });

  it("shows the target date and how far it is, red only for work past it", () => {
    render(
      <DigestView rows={rows} updates={[]} organizationSlug="acme" now={NOW} />,
    );
    const binaries = rowNamed("Signed Windows binaries");
    expect(binaries.textContent).toContain("Nov 18");
    expect(binaries.textContent).toContain("8 days overdue");
    expect(rowNamed("Faster customer onboarding").textContent).toContain(
      "in 35 days",
    );
    expect(rowNamed("Billing reconciliation").textContent).toContain(
      "in 19 days",
    );
    const late = within(binaries).getByText("8 days overdue");
    expect(late.className).toContain("text-tone-red");
    // the dates start at one place, whatever their distance says
    const starts = attentionRows().map((listed) => {
      const date = within(listed).getByText(/^[A-Z][a-z]{2} \d{1,2}$/);
      return date.parentElement?.className ?? "";
    });
    expect(
      starts.every((className) => !className.includes("justify-end")),
    ).toBe(true);
  });

  it("puts the worst first: red, then amber, then silence, each in the order given", () => {
    render(
      <DigestView rows={rows} updates={[]} organizationSlug="acme" now={NOW} />,
    );
    expect(
      attentionRows().map(
        (listed) => within(listed).getAllByRole("link")[0].textContent,
      ),
    ).toEqual([
      "Billing reconciliation",
      "Signed Windows binaries",
      "Scheduler rebuild",
      "Installer pilot",
      "Faster customer onboarding",
      "Pilot install at 5 sites",
      "Partner API access",
    ]);
  });

  it("says so, in both places, when there is nothing to show", () => {
    render(
      <DigestView rows={[]} updates={[]} organizationSlug="acme" now={NOW} />,
    );
    expect(screen.getByText("No active work needs attention")).toBeTruthy();
    expect(screen.getByText("No updates in the last seven days")).toBeTruthy();
    expect(document.querySelector('[data-slot="stat"]')).toBeNull();
  });

  it("keeps the latest five updates, and reveals the rest in place", () => {
    render(
      <DigestView
        rows={rows}
        updates={updates}
        organizationSlug="acme"
        now={NOW}
      />,
    );
    const rail = () =>
      within(screen.getByRole("list", { name: "Recent updates" }));
    expect(rail().getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByText("View all recent")).toBeTruthy();
    fireEvent.click(screen.getByText("View all recent"));
    expect(rail().getAllByRole("listitem")).toHaveLength(7);
    expect(screen.queryByText("View all recent")).toBeNull();
  });

  it("gives an update its author, when it was written, and its health", () => {
    render(
      <DigestView
        rows={rows}
        updates={[update({})]}
        organizationSlug="acme"
        now={NOW}
      />,
    );
    const card = within(
      screen.getByRole("list", { name: "Recent updates" }),
    ).getByRole("listitem");
    expect(
      within(card).getByRole("link", { name: "Setup wizard" }),
    ).toHaveAttribute(
      "href",
      `${projectRoute}?organizationSlug=acme&projectSlug=pilot`,
    );
    expect(within(card).getByRole("img", { name: "On track" })).toBeTruthy();
    expect(card.textContent).toContain("Bimo Prakoso · yesterday");
    expect(card.textContent).toContain("Wizard rewrite is in staging");
    // five or fewer updates: nothing to reveal
    expect(screen.queryByText("View all recent")).toBeNull();
  });

  // S2 (KFL-423, replaces the clamp of the pin's update card, update-card.tsx:78;
  // spec W23/D11): an update's text is shown whole. Fails today because the card
  // clamps the text to two lines (`line-clamp-2`).
  it("an update shows its whole text", () => {
    const body = `${"Signed builds still block half the pilot installs. ".repeat(8)}END`;
    expect(body.length).toBeGreaterThan(400);
    render(
      <DigestView
        rows={rows}
        updates={[update({ content: body })]}
        organizationSlug="acme"
        now={NOW}
      />,
    );
    const card = within(
      screen.getByRole("list", { name: "Recent updates" }),
    ).getByRole("listitem");
    const text = within(card).getByText(body);
    expect(text.textContent).toBe(body);
    expect(text.className).not.toMatch(/line-clamp/);
    expect(text.className).not.toMatch(/(^|\s)truncate(\s|$)/);
  });

  it("stacks each row on a phone, with names that are full-size targets", () => {
    viewport.mobile = true;
    render(
      <DigestView
        rows={rows}
        updates={updates}
        organizationSlug="acme"
        now={NOW}
      />,
    );
    for (const listed of attentionRows()) {
      const name = within(listed).getAllByRole("link")[0];
      expect(name.className).toContain("min-h-11");
    }
    expect(rowNamed("Signed Windows binaries").textContent).toContain(
      "Milestone · Installer pilot",
    );
    // an update's name is the way into its subject from the rail: a target too
    const rail = within(screen.getByRole("list", { name: "Recent updates" }));
    for (const link of rail.getAllByRole("link")) {
      expect(link.className).toContain("min-h-11");
    }
  });
});
