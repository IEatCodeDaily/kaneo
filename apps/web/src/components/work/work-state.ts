/**
 * The rules of the Work pages that need no React: which tone a status or a
 * health wears, where a milestone stands, and days between calendar dates.
 */

export type Tone = "gray" | "blue" | "green" | "amber" | "red";

export type Share = {
  completed: number;
  eligible: number;
  percent: number | null;
};

/** An icon's tone for a status. Archived is grey, whatever it was. */
export function statusTone(status: string, archived = false): Tone {
  if (archived) return "gray";
  if (status === "active" || status === "started" || status === "in-progress") {
    return "blue";
  }
  if (status === "completed") return "green";
  return "gray";
}

/** An icon's tone for a reported health. No report is grey. */
export function healthTone(health: string | null | undefined): Tone {
  if (health === "on-track") return "green";
  if (health === "at-risk") return "amber";
  if (health === "off-track") return "red";
  return "gray";
}

/** A digest reason: bad news in red or amber, silence in grey. */
export function reasonTone(reason: string): Tone {
  if (reason === "overdue" || reason === "off-track") return "red";
  if (reason === "at-risk" || reason === "due") return "amber";
  return "gray";
}

export type MilestoneState = "completed" | "in-progress" | "not-started";

/** Where a milestone stands: finished, begun, or not yet. */
export function milestoneState(milestone: {
  completedAt: string | Date | null;
  progress: { completed: number };
}): MilestoneState {
  if (milestone.completedAt) return "completed";
  return milestone.progress.completed > 0 ? "in-progress" : "not-started";
}

/** A calendar date ("YYYY-MM-DD") as local midnight, so the day shown is the day meant. */
export function calendarDate(date: string | null | undefined): Date | null {
  if (!date) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!match) return null;
  const day = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  );
  return Number.isNaN(day.getTime()) ? null : day;
}

/**
 * Whole days from today to a calendar date, negative once it has passed.
 * The hour never turns a date into its neighbour. Null without a usable date.
 */
export function daysUntil(
  date: string | null | undefined,
  now = new Date(),
): number | null {
  const day = calendarDate(date);
  if (!day) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((day.getTime() - today.getTime()) / 86_400_000);
}

/** Past the target date and still open: the only thing that is red. */
export function isLate(
  date: string | null | undefined,
  done: boolean,
  now = new Date(),
): boolean {
  const days = daysUntil(date, now);
  return !done && days !== null && days < 0;
}

/** A rounded whole percent, or null when nothing is eligible: "0 of 0" is never printed. */
export function wholePercent(share: Share): number | null {
  return share.percent === null ? null : Math.round(share.percent);
}

/** Keys for a list whose names may repeat: a name that repeats gets a number, never the array index. */
export function uniqueKeys(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const count = seen.get(name) ?? 0;
    seen.set(name, count + 1);
    return count ? `${name}#${count}` : name;
  });
}
