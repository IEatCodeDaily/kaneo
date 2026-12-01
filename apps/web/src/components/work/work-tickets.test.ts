import { describe, expect, it } from "vitest";
import type { ProjectMilestone } from "@/fetchers/project/get-project-milestones";
import type { ProjectTicket } from "@/fetchers/project/get-project-tickets";
import "./work-test-strings";
import {
  groupTicketsByMilestone,
  projectFigures,
  ticketStage,
  ticketTone,
} from "./work-tickets";

// 30 November 2026
const now = new Date(2026, 10, 30);

const ticket = (over: Partial<ProjectTicket> = {}): ProjectTicket => ({
  id: `t-${Math.random()}`,
  boardId: "b",
  boardSlug: "installer-pilot",
  boardName: "Installer pilot",
  number: 1,
  key: "PLT-1",
  title: "A ticket",
  status: "to-do",
  priority: null,
  archivedAt: null,
  startDate: null,
  dueDate: null,
  projectMilestoneId: null,
  rank: 0,
  addedAt: "2026-11-01T00:00:00.000Z",
  addedBy: "u",
  ...over,
});

const milestone = (over: Partial<ProjectMilestone> = {}): ProjectMilestone => ({
  id: "m",
  projectId: "p",
  name: "A milestone",
  description: null,
  targetDate: null,
  rank: 0,
  completedAt: null,
  completedBy: null,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  progress: { completed: 0, eligible: 0, percent: null },
  ...over,
});

describe("a ticket's status", () => {
  it("is one of four places, whichever word a board uses for it", () => {
    expect(ticketStage("to-do")).toBe("to-do");
    expect(ticketStage("triage")).toBe("to-do");
    expect(ticketStage("in-progress")).toBe("doing");
    expect(ticketStage("in-review")).toBe("doing");
    expect(ticketStage("done")).toBe("done");
    expect(ticketStage("canceled")).toBe("stopped");
    expect(ticketStage("duplicate")).toBe("stopped");
    // a board's own status is unknown work, not finished work
    expect(ticketStage("waiting for vendor")).toBe("to-do");
  });

  it("colours the word: grey until begun, blue while doing, green when done", () => {
    expect(ticketTone("to-do")).toBe("gray");
    expect(ticketTone("in-progress")).toBe("blue");
    expect(ticketTone("in-review")).toBe("blue");
    expect(ticketTone("done")).toBe("green");
    expect(ticketTone("canceled")).toBe("gray");
  });
});

describe("the four figures of a project", () => {
  const tickets = [
    ticket({ id: "1", status: "to-do" }),
    ticket({ id: "2", status: "in-progress" }),
    ticket({ id: "3", status: "in-review" }),
    ticket({ id: "4", status: "done" }),
    ticket({ id: "5", status: "done" }),
    ticket({ id: "6", status: "canceled" }),
  ];
  const milestones = [
    milestone({ id: "a", name: "Signed binaries", targetDate: "2026-11-18" }),
    milestone({ id: "b", name: "Pilot install", targetDate: "2026-12-02" }),
    milestone({
      id: "c",
      name: "Report",
      completedAt: "2026-11-20T00:00:00.000Z",
    }),
  ];

  it("counts tickets done as the project's own progress says, not from the list alone", () => {
    const figures = projectFigures({
      progress: { completed: 3, eligible: 10, percent: 30 },
      tickets,
      milestones,
      now,
    });
    expect(figures.done).toEqual({ completed: 3, eligible: 10, percent: 30 });
  });

  it("counts milestones complete out of all of them", () => {
    const figures = projectFigures({
      progress: { completed: 0, eligible: 0, percent: null },
      tickets,
      milestones,
      now,
    });
    expect(figures.milestones).toEqual({ completed: 1, total: 3, percent: 33 });
  });

  it("counts the tickets being worked on, one segment per ticket", () => {
    const figures = projectFigures({
      progress: { completed: 0, eligible: 0, percent: null },
      tickets,
      milestones,
      now,
    });
    // in progress and in review are being worked on; to do, done and canceled are not
    expect(figures.inProgress.count).toBe(2);
    expect(figures.inProgress.total).toBe(6);
    expect(figures.inProgress.segments.map((segment) => segment.tone)).toEqual([
      "gray",
      "blue",
      "blue",
      "green",
      "green",
      "gray",
    ]);
    expect(figures.inProgress.segments[0]?.title).toBe("PLT-1");
  });

  it("counts the milestones past their target and still open, in red", () => {
    const figures = projectFigures({
      progress: { completed: 0, eligible: 0, percent: null },
      tickets,
      milestones,
      now,
    });
    expect(figures.overdue.count).toBe(1);
    expect(figures.overdue.total).toBe(3);
    expect(figures.overdue.segments.map((segment) => segment.tone)).toEqual([
      "red",
      "gray",
      "gray",
    ]);
    expect(figures.overdue.segments[0]?.title).toBe("Signed binaries");
  });

  it("a target day that is today is not overdue, and a finished one never is", () => {
    const figures = projectFigures({
      progress: { completed: 0, eligible: 0, percent: null },
      tickets: [],
      milestones: [
        milestone({ id: "a", targetDate: "2026-11-30" }),
        milestone({
          id: "b",
          targetDate: "2026-11-01",
          completedAt: "2026-11-02T00:00:00.000Z",
        }),
      ],
      now,
    });
    expect(figures.overdue.count).toBe(0);
  });

  it("holds nothing: no percent, no segment, never a division by zero", () => {
    const figures = projectFigures({
      progress: { completed: 0, eligible: 0, percent: null },
      tickets: [],
      milestones: [],
      now,
    });
    expect(figures.milestones).toEqual({
      completed: 0,
      total: 0,
      percent: null,
    });
    expect(figures.overdue).toEqual({ count: 0, total: 0, segments: [] });
    expect(figures.inProgress).toEqual({ count: 0, total: 0, segments: [] });
  });

  it("a ticket put away is not counted and gets no piece", () => {
    const figures = projectFigures({
      progress: { completed: 0, eligible: 0, percent: null },
      tickets: [
        ticket({ id: "1", status: "in-progress" }),
        ticket({
          id: "2",
          status: "in-progress",
          archivedAt: "2026-11-10T00:00:00.000Z",
        }),
      ],
      milestones: [],
      now,
    });
    expect(figures.inProgress).toEqual({
      count: 1,
      total: 1,
      segments: [{ tone: "blue", title: "PLT-1" }],
    });
  });
});

describe("tickets by milestone", () => {
  const signing = milestone({ id: "a", name: "Signed binaries", rank: 0 });
  const pilot = milestone({ id: "b", name: "Pilot install", rank: 1 });
  const tickets = [
    ticket({ id: "1", key: "PLT-9", projectMilestoneId: "b" }),
    ticket({ id: "2", key: "PLT-2", projectMilestoneId: null }),
    ticket({ id: "3", key: "PLT-1", projectMilestoneId: "a" }),
    ticket({ id: "4", key: "PLT-5", projectMilestoneId: "a" }),
  ];

  it("groups tickets under their milestone in the milestones' order, the rest last", () => {
    const groups = groupTicketsByMilestone(tickets, [pilot, signing]);
    expect(groups.map((group) => group.milestone?.name ?? null)).toEqual([
      "Pilot install",
      "Signed binaries",
      null,
    ]);
    expect(groups[0]?.tickets.map((item) => item.key)).toEqual(["PLT-9"]);
    expect(groups[1]?.tickets.map((item) => item.key)).toEqual([
      "PLT-1",
      "PLT-5",
    ]);
    expect(groups[2]?.tickets.map((item) => item.key)).toEqual(["PLT-2"]);
  });

  it("leaves out a milestone that holds no ticket", () => {
    const empty = milestone({ id: "z", name: "Empty", rank: 2 });
    const groups = groupTicketsByMilestone(tickets, [pilot, signing, empty]);
    expect(groups.map((group) => group.milestone?.id)).toEqual([
      "b",
      "a",
      undefined,
    ]);
  });

  it("a ticket whose milestone is unknown sits under nothing, not under a wrong one", () => {
    const groups = groupTicketsByMilestone(
      [ticket({ id: "9", projectMilestoneId: "gone" })],
      [signing],
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]?.milestone).toBeNull();
    expect(groups[0]?.tickets).toHaveLength(1);
  });
});
