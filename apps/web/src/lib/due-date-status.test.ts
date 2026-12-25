import { afterEach, describe, expect, it, vi } from "vitest";
import { getDueDateStatus, isTaskCompleted } from "./due-date-status";
import { ticketDueState } from "./my-tasks-view";

const YESTERDAY = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
const TOMORROW = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
const NEXT_MONTH = new Date(
  Date.now() + 30 * 24 * 60 * 60 * 1000,
).toISOString();

describe("getDueDateStatus", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("flags overdue and due-soon dates for open tasks", () => {
    expect(getDueDateStatus(YESTERDAY)).toBe("overdue");
    expect(getDueDateStatus(TOMORROW)).toBe("due-soon");
    expect(getDueDateStatus(NEXT_MONTH)).toBe("far-future");
    expect(getDueDateStatus(null)).toBe("no-due-date");
  });

  it("turns overdue the day after, at local midnight", () => {
    vi.useFakeTimers();
    const due = new Date(2026, 11, 24, 7).toISOString();
    vi.setSystemTime(new Date(2026, 11, 24, 23, 59));
    expect(getDueDateStatus(due)).toBe("due-soon");
    vi.setSystemTime(new Date(2026, 11, 25, 0, 1));
    expect(getDueDateStatus(due)).toBe("overdue");
    // The My Tickets filter must agree with the colour.
    expect(ticketDueState(due, false, new Date())).toBe("overdue");
  });

  it("never warns about a completed task, however overdue", () => {
    // The fork returns the dedicated "completed" status (#178) instead of
    // upstream's "far-future" so surfaces can grey the date out rather than
    // merely not-warn. Either way, no overdue/due-soon warning may appear.
    expect(getDueDateStatus(YESTERDAY, true)).toBe("completed");
    expect(getDueDateStatus(TOMORROW, true)).toBe("completed");
  });
});

describe("isTaskCompleted", () => {
  const columns = [
    { slug: "to-do", isFinal: false },
    { slug: "shipped", isFinal: true },
  ];

  it("uses the column isFinal flag when columns are available", () => {
    expect(isTaskCompleted("shipped", columns)).toBe(true);
    expect(isTaskCompleted("to-do", columns)).toBe(false);
  });

  it("does not assume a column named done is final", () => {
    expect(isTaskCompleted("done", [{ slug: "done", isFinal: false }])).toBe(
      false,
    );
  });

  it("falls back to the slug when columns are not loaded", () => {
    expect(isTaskCompleted("done")).toBe(true);
    expect(isTaskCompleted("archived")).toBe(true);
    expect(isTaskCompleted("in-progress")).toBe(false);
    expect(isTaskCompleted("done", [])).toBe(true);
  });

  // The public views hold the column, so they must not take the slug path: a
  // project whose final column is named anything else warned on finished tasks.
  it("resolves a final column that is not named done", () => {
    const columns = [
      { slug: "in-progress", isFinal: false },
      { slug: "shipped", isFinal: true },
    ];

    expect(isTaskCompleted("shipped", columns)).toBe(true);
    expect(
      getDueDateStatus(YESTERDAY, isTaskCompleted("shipped", columns)),
    ).toBe("completed");
    expect(getDueDateStatus(YESTERDAY, isTaskCompleted("shipped"))).toBe(
      "overdue",
    );
  });
});
