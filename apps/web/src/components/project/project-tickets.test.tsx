import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectTickets } from "./project-tickets";

// words come back as their keys; the rest of the module stays real, as the app's locale needs it
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

// the list draws a desk or a phone layout, and links through the router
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

vi.mock("./project-ticket-row", () => ({
  default: ({ ticket }: { ticket: { key: string; id: string } }) => (
    <div data-testid="project-ticket-row" data-key={ticket.key}>
      {ticket.id}
    </div>
  ),
  ProjectTicketRow: ({ ticket }: { ticket: { key: string; id: string } }) => (
    <div data-testid="project-ticket-row" data-key={ticket.key}>
      {ticket.id}
    </div>
  ),
}));

afterEach(() => {
  cleanup();
  viewport.mobile = false;
});

const project = (id: string) => ({
  id,
  slug: id,
  name: id,
  status: "started" as const,
  archivedAt: null,
});

const ticket = {
  id: "task-1",
  boardId: "board-1",
  boardSlug: "delivery",
  boardName: "Delivery",
  number: 1,
  key: "delivery-1",
  title: "Ship it",
  status: "to-do",
  priority: "high",
  archivedAt: null,
  startDate: null,
  dueDate: null,
  projectMilestoneId: null,
  rank: 0,
  addedAt: "2026-08-27T00:00:00.000Z",
  addedBy: "user-1",
};

describe("ProjectTickets", () => {
  it("renders canonical board keys and canonical Ticket routes for scoped tickets", () => {
    render(
      <ProjectTickets
        organizationSlug="acme"
        project={project("one")}
        tickets={[ticket]}
      />,
    );
    expect(screen.getByTestId("project-tickets-list")).toBeInTheDocument();
    expect(screen.getByText("delivery-1")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Ship it/ });
    // the ticket's canonical address: its board's key and its id, through the organization
    expect(link.getAttribute("href")).toBe(
      "/dashboard/organization/$organizationSlug/board/$boardSlug/task/$taskId?organizationSlug=acme&boardSlug=delivery&taskId=task-1",
    );
  });

  it("groups board tickets by canonical status instead of rendering flat rows", () => {
    const statuses = [
      "to-do",
      "in-progress",
      "in-review",
      "done",
      "triage",
      "planned",
      "canceled",
      "duplicate",
    ];
    render(
      <ProjectTickets
        organizationSlug="acme"
        project={project("one")}
        tickets={[
          ...statuses.map((status, index) => ({
            ...ticket,
            id: `task-${index}`,
            key: `delivery-${index}`,
            status,
          })),
          {
            ...ticket,
            id: "task-custom",
            key: "delivery-custom",
            status: "custom",
          },
        ]}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "projects:tickets.views.board" }),
    );
    const columns = statuses.map((status) =>
      screen.getByTestId(`project-ticket-board-${status}`),
    );
    expect(columns.map((column) => column.getAttribute("data-testid"))).toEqual(
      statuses.map((status) => `project-ticket-board-${status}`),
    );
    expect(screen.getByTestId("project-ticket-board-other")).toHaveTextContent(
      "task-custom",
    );
    for (const column of columns)
      expect(column).not.toHaveTextContent("task-custom");
  });

  it("partitions timeline tickets into dated and unscheduled groups", () => {
    render(
      <ProjectTickets
        organizationSlug="acme"
        project={project("one")}
        tickets={[
          {
            ...ticket,
            startDate: "2026-08-01T00:00:00.000Z",
            dueDate: "2026-08-03T00:00:00.000Z",
          },
          { ...ticket, id: "task-2", key: "delivery-2" },
        ]}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "projects:tickets.views.timeline" }),
    );
    expect(
      screen.getByTestId("project-ticket-timeline-dated"),
    ).toHaveTextContent("task-1");
    expect(
      screen.getByTestId("project-ticket-timeline-unscheduled"),
    ).toHaveTextContent("task-2");
    expect(
      screen.getByTestId("project-ticket-timeline-bounds"),
    ).toHaveTextContent("2026-08-01");
    expect(screen.getByTestId("project-ticket-timeline-dated")).toHaveClass(
      "overflow-x-auto",
    );
    expect(screen.getByTestId("project-ticket-timeline-scale")).toHaveClass(
      "min-w-[42rem]",
    );
    expect(
      screen.getByTestId("project-ticket-timeline-rail-task-1"),
    ).toBeVisible();
    expect(
      screen.getByTestId("project-ticket-timeline-bar-task-1"),
    ).toHaveStyle({
      width: "100%",
    });
    expect(
      screen.queryByRole("button", { name: /save|move|resize/i }),
    ).toBeNull();
  });

  it("falls back to single-endpoint bars for start-only and due-only tickets", () => {
    render(
      <ProjectTickets
        organizationSlug="acme"
        project={project("one")}
        tickets={[
          {
            ...ticket,
            id: "start-only",
            key: "delivery-s",
            startDate: "2026-08-01T00:00:00.000Z",
            dueDate: null,
          },
          {
            ...ticket,
            id: "due-only",
            key: "delivery-d",
            startDate: null,
            dueDate: "2026-08-05T00:00:00.000Z",
          },
        ]}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "projects:tickets.views.timeline" }),
    );
    expect(
      screen.getByTestId("project-ticket-timeline-rail-start-only"),
    ).toBeVisible();
    expect(
      screen.getByTestId("project-ticket-timeline-bar-start-only"),
    ).toHaveStyle({ left: "0%", width: "2%" });
    expect(
      screen.getByTestId("project-ticket-timeline-rail-due-only"),
    ).toBeVisible();
    expect(
      screen.getByTestId("project-ticket-timeline-bar-due-only"),
    ).toHaveStyle({ left: "100%", width: "2%" });
    expect(
      screen.getByTestId("project-ticket-timeline-bounds"),
    ).toHaveTextContent("2026-08-01 – 2026-08-05");
  });

  it("rehydrates all preferences for each project", () => {
    const { rerender } = render(
      <ProjectTickets
        organizationSlug="acme"
        project={project("one")}
        tickets={[ticket]}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "projects:tickets.views.board" }),
    );
    fireEvent.change(
      screen.getByLabelText("projects:tickets.filters.priority"),
      { target: { value: "high" } },
    );
    rerender(
      <ProjectTickets
        organizationSlug="acme"
        project={project("two")}
        tickets={[ticket]}
      />,
    );
    expect(screen.getByTestId("project-tickets-list")).toBeInTheDocument();
    rerender(
      <ProjectTickets
        organizationSlug="acme"
        project={project("one")}
        tickets={[ticket]}
      />,
    );
    expect(screen.getByTestId("project-tickets-board")).toBeInTheDocument();
    expect(
      screen.getByLabelText("projects:tickets.filters.priority"),
    ).toHaveValue("high");
  });

  it("the Status and Priority choices, and the board's columns, say what the rows say", () => {
    localStorage.removeItem("project-ticket-preferences:one");
    render(
      <ProjectTickets
        organizationSlug="acme"
        project={project("one")}
        tickets={[ticket]}
      />,
    );
    // a ticket keeps its board's words; a choice among tickets offers those words, not ids
    const status = screen.getByLabelText("projects:tickets.filters.status");
    expect(
      within(status).getByRole("option", { name: "tasks:status.to-do" }),
    ).toBeInTheDocument();
    expect(within(status).queryByRole("option", { name: "to-do" })).toBeNull();
    const priority = screen.getByLabelText("projects:tickets.filters.priority");
    expect(
      within(priority).getByRole("option", { name: "work:high" }),
    ).toBeInTheDocument();
    expect(within(priority).queryByRole("option", { name: "high" })).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "projects:tickets.views.board" }),
    );
    expect(screen.getByTestId("project-ticket-board-to-do")).toHaveTextContent(
      "tasks:status.to-do",
    );
  });

  it("narrowed to one milestone, holds only its tickets and offers no other view", () => {
    // what earlier cases saved for this project must not choose the view here
    localStorage.removeItem("project-ticket-preferences:one");
    render(
      <ProjectTickets
        organizationSlug="acme"
        project={project("one")}
        only="milestone-1"
        tickets={[
          { ...ticket, projectMilestoneId: "milestone-1" },
          {
            ...ticket,
            id: "task-2",
            key: "delivery-2",
            title: "Elsewhere",
            projectMilestoneId: "milestone-2",
          },
        ]}
      />,
    );
    expect(screen.getByRole("link", { name: /Ship it/ })).toBeInTheDocument();
    expect(screen.queryByText("Elsewhere")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "projects:tickets.views.board" }),
    ).toBeNull();
    // and the same page, not narrowed, holds both
    cleanup();
    render(
      <ProjectTickets
        organizationSlug="acme"
        project={project("one")}
        tickets={[
          { ...ticket, projectMilestoneId: "milestone-1" },
          { ...ticket, id: "task-2", key: "delivery-2", title: "Elsewhere" },
        ]}
      />,
    );
    expect(screen.getByText("Elsewhere")).toBeInTheDocument();
  });

  it("renders the empty state when there are no scoped tickets", () => {
    render(
      <ProjectTickets
        organizationSlug="acme"
        project={project("one")}
        tickets={[]}
      />,
    );
    expect(screen.getByTestId("project-tickets-empty")).toBeInTheDocument();
  });
});
