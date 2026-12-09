import { describe, expect, it } from "vitest";
import type { ProjectMilestone } from "@/fetchers/project/get-project-milestones";
import type { ProjectTicket } from "@/fetchers/project/get-project-tickets";
import "./work-test-strings";
import {
  groupTicketsByMilestone,
  ticketStage,
  ticketTone,
} from "./work-tickets";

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
