// The arithmetic of an initiative's timeline, with no React in it: the stretch of
// time everything is drawn against, where a date sits in it, and its months.
import { calendarDate } from "./work-state";

/** Anything with a start and a target date, as the timeline draws it. */
export type Dated = {
  startDate: string | null;
  targetDate: string | null;
};

export type Span = { start: Date; end: Date };

const DAY = 86_400_000;

const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

/**
 * The stretch of time a timeline is drawn against: from the earliest date on
 * it to the latest, today included, with a day of air before and two after.
 * A line needs length.
 */
export function timelineSpan(
  projects: Dated[],
  milestones: Array<{ targetDate: string | null }>,
  now: Date,
): Span {
  const dates = [
    ...projects.flatMap((project) => [project.startDate, project.targetDate]),
    ...milestones.map((milestone) => milestone.targetDate),
  ]
    .map(calendarDate)
    .filter((date): date is Date => date !== null);
  dates.push(startOfDay(now));
  const first = Math.min(...dates.map(Number));
  const last = Math.max(...dates.map(Number));
  return { start: new Date(first - DAY), end: new Date(last + 2 * DAY) };
}

/** Where a date sits in the span, as a percent in tenths. */
export function timelinePercent(date: Date, span: Span): number {
  const total = span.end.getTime() - span.start.getTime();
  return (
    Math.round(((date.getTime() - span.start.getTime()) / total) * 1000) / 10
  );
}

/** The calendar months the span crosses, each as wide as its days inside it. */
export function timelineMonths(span: Span) {
  const total = span.end.getTime() - span.start.getTime();
  const months: { key: string; start: Date; percent: number }[] = [];
  const cursor = new Date(span.start.getFullYear(), span.start.getMonth(), 1);
  while (cursor < span.end) {
    const next = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
    const from = Math.max(cursor.getTime(), span.start.getTime());
    const to = Math.min(next.getTime(), span.end.getTime());
    months.push({
      key: `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`,
      start: new Date(cursor),
      percent: ((to - from) / total) * 100,
    });
    cursor.setTime(next.getTime());
  }
  return months;
}
