import { describe, expect, it } from "vitest";
import {
  calendarDate,
  daysUntil,
  healthTone,
  isLate,
  milestoneState,
  reasonTone,
  statusTone,
  uniqueKeys,
  wholePercent,
} from "./work-state";

describe("Work rules", () => {
  it("wears the tone of its status, and grey once archived", () => {
    expect(statusTone("planned")).toBe("gray");
    expect(statusTone("active")).toBe("blue");
    expect(statusTone("started")).toBe("blue");
    expect(statusTone("completed")).toBe("green");
    expect(statusTone("canceled")).toBe("gray");
    expect(statusTone("active", true)).toBe("gray");
  });

  it("wears health in its tone, and grey when nothing was reported", () => {
    expect(healthTone("on-track")).toBe("green");
    expect(healthTone("at-risk")).toBe("amber");
    expect(healthTone("off-track")).toBe("red");
    expect(healthTone(null)).toBe("gray");
    expect(healthTone(undefined)).toBe("gray");
  });

  it("keeps bad news red or amber, and silence grey", () => {
    expect(reasonTone("overdue")).toBe("red");
    expect(reasonTone("off-track")).toBe("red");
    expect(reasonTone("at-risk")).toBe("amber");
    expect(reasonTone("due")).toBe("amber");
    expect(reasonTone("no-update")).toBe("gray");
    expect(reasonTone("stale")).toBe("gray");
  });

  it("says where a milestone stands from its completion and its tickets", () => {
    const done = new Date("2026-11-10T00:00:00.000Z");
    expect(
      milestoneState({ completedAt: done, progress: { completed: 1 } }),
    ).toBe("completed");
    expect(
      milestoneState({ completedAt: null, progress: { completed: 1 } }),
    ).toBe("in-progress");
    expect(
      milestoneState({ completedAt: null, progress: { completed: 0 } }),
    ).toBe("not-started");
  });

  it("counts whole calendar days to a date, and nothing without a date", () => {
    const now = new Date(2026, 10, 26, 14, 0, 0);
    expect(daysUntil("2026-11-26", now)).toBe(0);
    expect(daysUntil("2026-11-20", now)).toBe(-6);
    expect(daysUntil("2026-12-31", now)).toBe(35);
    expect(daysUntil("2026-12-02T00:00:00.000Z", now)).toBe(6);
    expect(daysUntil(null, now)).toBeNull();
    expect(daysUntil("not a date", now)).toBeNull();
    // the hour of the day never turns a date into its neighbour
    expect(daysUntil("2026-12-02", new Date(2026, 10, 26, 23, 59))).toBe(6);
    expect(daysUntil("2027-01-01", new Date(2026, 11, 31, 23, 30))).toBe(1);
  });

  it("reads a calendar date as the day meant, in whatever zone the viewer sits", () => {
    const read = calendarDate("2026-12-31");
    expect([read?.getFullYear(), read?.getMonth(), read?.getDate()]).toEqual([
      2026, 11, 31,
    ]);
    expect(calendarDate("soon")).toBeNull();
    expect(calendarDate("")).toBeNull();
  });

  it("is red only for open work past its target date", () => {
    const now = new Date(2026, 10, 26);
    expect(isLate("2026-11-20", false, now)).toBe(true);
    expect(isLate("2026-11-20", true, now)).toBe(false);
    expect(isLate("2026-12-31", false, now)).toBe(false);
    expect(isLate(null, false, now)).toBe(false);
  });

  it("rounds a percent, and prints none when nothing is eligible", () => {
    expect(wholePercent({ completed: 1, eligible: 3, percent: 33.33 })).toBe(
      33,
    );
    expect(
      wholePercent({ completed: 0, eligible: 0, percent: null }),
    ).toBeNull();
  });

  it("keys a list by its names, numbering only a name that repeats", () => {
    expect(uniqueKeys(["a", "b", "a", "a"])).toEqual(["a", "b", "a#1", "a#2"]);
    expect(uniqueKeys([])).toEqual([]);
  });
});
