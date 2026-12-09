import type { ProjectMilestone } from "@/fetchers/project/get-project-milestones";
import type { ProjectTicket } from "@/fetchers/project/get-project-tickets";
import type { Tone } from "./work-state";

/**
 * What a project's tickets say, with no React in it: where a ticket stands,
 * and tickets grouped by milestone.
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
