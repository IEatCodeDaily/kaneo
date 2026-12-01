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
    const query = new URLSearchParams({ ...params, ...search }).toString();
    return (
      <a className={className} aria-label={label} href={`${to}?${query}`}>
        {children}
      </a>
    );
  },
}));

import type { ProjectMilestone } from "@/fetchers/project/get-project-milestones";
import type { ProjectTicket } from "@/fetchers/project/get-project-tickets";
import { TicketsTable } from "./project-tickets-view";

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

const milestone = (over: Partial<ProjectMilestone> = {}): ProjectMilestone => ({
  id: "a",
  projectId: "p1",
  name: "Signed Windows binaries",
  description: null,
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
    id: "b",
    name: "Pilot install at 5 sites",
    targetDate: "2026-12-02",
    rank: 1,
    progress: share(0, 1),
  }),
];

const ticket = (over: Partial<ProjectTicket>): ProjectTicket => ({
  id: "t1",
  boardId: "b1",
  boardSlug: "installer-pilot",
  boardName: "Installer pilot",
  number: 142,
  key: "PLT-142",
  title: "Sign the Windows installer binary",
  status: "in-progress",
  priority: "high",
  archivedAt: null,
  startDate: null,
  dueDate: "2026-11-20",
  projectMilestoneId: "a",
  rank: 0,
  addedAt: "2026-11-01T00:00:00.000Z",
  addedBy: "u1",
  ...over,
});

const tickets = [
  ticket({}),
  ticket({
    id: "t2",
    key: "PLT-160",
    title: "Verify signature on Windows 11",
    status: "done",
    priority: "medium",
    dueDate: "2026-11-15",
  }),
  ticket({
    id: "t3",
    key: "PLT-158",
    title: "Install at Sinar Teknik",
    projectMilestoneId: "b",
    dueDate: null,
  }),
  ticket({
    id: "t4",
    key: "PLT-170",
    title: "Loose end",
    status: "to-do",
    priority: null,
    projectMilestoneId: null,
  }),
];

function draw(over: Partial<React.ComponentProps<typeof TicketsTable>> = {}) {
  const on = {
    move: vi.fn(),
    remove: vi.fn(),
    milestone: {
      editMilestone: vi.fn(),
      completeMilestone: vi.fn(),
      reopenMilestone: vi.fn(),
      deleteMilestone: vi.fn(),
    },
  };
  const utils = render(
    <TicketsTable
      project={{
        id: "p1",
        slug: "installer-pilot",
        name: "Installer pilot",
        status: "started",
        archivedAt: null,
      }}
      tickets={tickets}
      milestones={milestones}
      organizationSlug="acme"
      now={NOW}
      can={{ edit: true }}
      on={on}
      {...over}
    />,
  );
  return { ...utils, on };
}

const table = () => screen.getByRole("table", { name: "Tickets" });

describe("TicketsTable", () => {
  it("groups tickets under their milestone, in the milestones' order, the rest last", () => {
    draw();
    const rows = within(table())
      .getAllByRole("row")
      .map((row) => row.textContent);
    // the head, a milestone's line, its tickets, the next milestone's line, its ticket, then the rest
    expect(rows).toHaveLength(8);
    expect(rows[1]).toContain("Signed Windows binaries");
    expect(rows[1]).toContain("1 of 3 tickets · 33%");
    expect(rows[2]).toContain("PLT-142");
    expect(rows[3]).toContain("PLT-160");
    expect(rows[4]).toContain("Pilot install at 5 sites");
    expect(rows[4]).toContain("0 of 1 ticket · 0%");
    expect(rows[5]).toContain("PLT-158");
    expect(rows[6]).toContain("Unassigned");
    expect(rows[7]).toContain("PLT-170");
  });

  it("a milestone's line says how it stands and when it is due", () => {
    draw();
    const row = within(table()).getAllByRole("row")[1] as HTMLElement;
    expect(
      within(row).getByRole("img", { name: "In progress" }),
    ).toBeInTheDocument();
    expect(row).toHaveTextContent("Nov 18");
    expect(row).toHaveTextContent("8 days overdue");
    // its name opens this list narrowed to it
    expect(
      within(row).getByRole("link", { name: /Signed Windows/ }),
    ).toHaveAttribute("href", expect.stringContaining("milestone=a"));
  });

  it("a ticket's line says its key, title, status, priority and due date", () => {
    draw();
    const row = within(table()).getAllByRole("row")[2] as HTMLElement;
    const link = within(row).getByRole("link", { name: /^PLT-142/ });
    expect(link).toHaveAttribute(
      "href",
      expect.stringContaining("boardSlug=installer-pilot&taskId=t1"),
    );
    expect(
      within(row).getByRole("img", { name: "In Progress" }),
    ).toBeInTheDocument();
    expect(within(row).getByText("High")).toBeInTheDocument();
    expect(row).toHaveTextContent("Nov 20");
    expect(row).toHaveTextContent("6 days overdue");
    // the arrow opens the ticket too
    expect(
      within(row).getByRole("link", {
        name: "Open Sign the Windows installer binary",
      }),
    ).toBeInTheDocument();
  });

  it("a ticket that is done is not late, and one with no priority says nothing", () => {
    draw();
    const rows = within(table()).getAllByRole("row");
    const done = rows[3] as HTMLElement;
    expect(done).toHaveTextContent("Nov 15");
    expect(done).not.toHaveTextContent(/overdue/);
    expect(done).toHaveTextContent("Medium");
    const loose = rows[7] as HTMLElement;
    expect(loose).not.toHaveTextContent("Priority");
    expect(loose).toHaveTextContent("—");
  });

  it("who may edit moves a ticket from its row's menu, or takes it off the project", () => {
    const { on } = draw();
    const row = within(table()).getAllByRole("row")[2] as HTMLElement;
    fireEvent.click(
      within(row).getByRole("button", {
        name: "Actions for Sign the Windows installer binary",
      }),
    );
    // the milestone it is in is the one checked
    expect(
      screen.getByRole("menuitemradio", { name: "Signed Windows binaries" }),
    ).toHaveAttribute("aria-checked", "true");
    expect(
      screen.getByRole("menuitemradio", { name: "Unassigned" }),
    ).toHaveAttribute("aria-checked", "false");
    fireEvent.click(
      screen.getByRole("menuitemradio", { name: "Pilot install at 5 sites" }),
    );
    expect(on.move).toHaveBeenCalledWith(
      expect.objectContaining({ id: "t1" }),
      "b",
    );
    fireEvent.click(
      within(row).getByRole("button", {
        name: "Actions for Sign the Windows installer binary",
      }),
    );
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Remove from project" }),
    );
    expect(on.remove).toHaveBeenCalledWith(
      expect.objectContaining({ id: "t1" }),
    );
  });

  it("a milestone's own menu sits on its line", () => {
    const { on } = draw();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Actions for Signed Windows binaries",
      }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Complete" }));
    expect(on.milestone.completeMilestone).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a" }),
    );
  });

  it("who may only look gets the way in, and no way of writing", () => {
    draw({ can: { edit: false } });
    expect(
      screen.getByRole("link", {
        name: "Open Sign the Windows installer binary",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Actions for/ })).toBeNull();
  });

  it("a finished project's milestones are not overdue either", () => {
    draw({
      project: {
        id: "p1",
        slug: "s",
        name: "N",
        status: "completed",
        archivedAt: null,
      },
    });
    expect(
      screen.getByRole("img", { name: "In progress" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/overdue/)).toBeNull();
  });

  it("given one milestone's tickets, it draws that milestone alone", () => {
    draw({
      tickets: tickets.filter((item) => item.projectMilestoneId === "b"),
    });
    const rows = within(table()).getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(rows[1]).toHaveTextContent("Pilot install at 5 sites");
    expect(rows[2]).toHaveTextContent("PLT-158");
  });

  it("on a phone the milestones and their tickets stack", () => {
    viewport.mobile = true;
    draw();
    expect(screen.queryByRole("table")).toBeNull();
    const list = screen.getByRole("list", { name: "Tickets" });
    const items = within(list).getAllByRole("listitem");
    // a milestone, its two tickets, a milestone, its ticket, the rest's line, its ticket
    expect(items).toHaveLength(7);
    expect(items[0]).toHaveTextContent("Signed Windows binaries");
    expect(items[0]).toHaveTextContent("1 of 3 tickets · 33%");
    expect(items[1]).toHaveTextContent("PLT-142");
    expect(items[1]).toHaveTextContent("In Progress");
    expect(items[1]).toHaveTextContent("High");
    expect(items[1]).toHaveTextContent("6 days overdue");
    expect(
      within(items[1] as HTMLElement).getByRole("link", { name: /^PLT-142/ }),
    ).toHaveClass("min-h-11");
  });
});
