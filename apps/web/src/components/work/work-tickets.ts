import type { ProjectMilestone } from "@/fetchers/project/get-project-milestones";
import type { ProjectTicket } from "@/fetchers/project/get-project-tickets";
import { isLate, type Share, type Tone } from "./work-state";

/**
 * What a project's tickets say, with no React in it: where a ticket stands,
 * the four figures of the page, and tickets grouped by milestone.
 */

/** Where a ticket stands: four places, whichever words a board uses for them. */
export type TicketStage = "to-do" | "doing" | "done" | "stopped";

const DOING = new Set(["in-progress", "in-review"]);
const DONE = new Set(["done"]);
const STOPPED = new Set(["canceled", "duplicate"]);

/** A board's own status is work not begun, never work finished. */
export function ticketStage(status: string): TicketStage {
  if (DOING.has(status)) return "doing";
  if (DONE.has(status)) return "done";
  if (STOPPED.has(status)) return "stopped";
  return "to-do";
}

/** Grey until begun, blue while being worked on, green when done. */
export function ticketTone(status: string): Tone {
  const stage = ticketStage(status);
  return stage === "doing" ? "blue" : stage === "done" ? "green" : "gray";
}

/** A line cut into one piece per thing, each coloured by how that thing stands. */
export type Segments = {
  count: number;
  total: number;
  segments: { tone: Tone; title: string }[];
};

export type ProjectFigures = {
  /** The project's own progress, as the server counts it. */
  done: Share;
  milestones: { completed: number; total: number; percent: number | null };
  inProgress: Segments;
  overdue: Segments;
};

/**
 * The four figures of a project. Tickets put away are not counted; "0 of 0"
 * never appears, because a figure over nothing carries no percent and no
 * piece.
 */
export function projectFigures({
  progress,
  tickets,
  milestones,
  now = new Date(),
}: {
  progress: Share;
  tickets: ProjectTicket[];
  milestones: ProjectMilestone[];
  now?: Date;
}): ProjectFigures {
  const live = tickets.filter((ticket) => !ticket.archivedAt);
  const openAndLate = (milestone: ProjectMilestone) =>
    isLate(milestone.targetDate, Boolean(milestone.completedAt), now);
  const completed = milestones.filter((milestone) => milestone.completedAt);
  return {
    done: progress,
    milestones: {
      completed: completed.length,
      total: milestones.length,
      percent: milestones.length
        ? Math.round((completed.length / milestones.length) * 100)
        : null,
    },
    inProgress: {
      count: live.filter((ticket) => ticketStage(ticket.status) === "doing")
        .length,
      total: live.length,
      segments: live.map((ticket) => ({
        tone: ticketTone(ticket.status),
        title: ticket.key,
      })),
    },
    overdue: {
      count: milestones.filter(openAndLate).length,
      total: milestones.length,
      segments: milestones.map((milestone) => ({
        tone: openAndLate(milestone) ? "red" : "gray",
        title: milestone.name,
      })),
    },
  };
}

export type TicketGroup = {
  milestone: ProjectMilestone | null;
  tickets: ProjectTicket[];
};

/**
 * Tickets under their milestone, in the milestones' own order; tickets with no
 * milestone, or with one that is no longer there, come last under nothing. A
 * milestone that holds no ticket is left out.
 */
export function groupTicketsByMilestone(
  tickets: ProjectTicket[],
  milestones: ProjectMilestone[],
): TicketGroup[] {
  const known = new Set(milestones.map((milestone) => milestone.id));
  const placed = new Map<string | null, ProjectTicket[]>();
  for (const ticket of tickets) {
    const id = ticket.projectMilestoneId;
    const key = id && known.has(id) ? id : null;
    placed.set(key, [...(placed.get(key) ?? []), ticket]);
  }
  const groups: TicketGroup[] = milestones
    .filter((milestone) => placed.has(milestone.id))
    .map((milestone) => ({
      milestone,
      tickets: placed.get(milestone.id) ?? [],
    }));
  const rest = placed.get(null);
  if (rest?.length) groups.push({ milestone: null, tickets: rest });
  return groups;
}
