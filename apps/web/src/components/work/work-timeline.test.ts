import { describe, expect, it } from "vitest";
import { timelineMonths, timelinePercent, timelineSpan } from "./work-timeline";

// the day the approved set was drawn for
const NOW = new Date("2026-11-26T09:00:00Z");

const project = (startDate: string | null, targetDate: string | null) => ({
  startDate,
  targetDate,
});

describe("timelineSpan", () => {
  it("runs from the earliest date drawn to the latest, today included, with air at both ends", () => {
    const span = timelineSpan(
      [
        project("2026-11-10", "2026-12-19"),
        project("2026-11-20", "2027-01-30"),
      ],
      [{ targetDate: "2026-11-18" }],
      NOW,
    );
    expect(span.start.toISOString().slice(0, 10)).toBe("2026-11-09");
    expect(span.end.toISOString().slice(0, 10)).toBe("2027-02-01");
  });

  it("does not collapse when nothing is dated: today is always inside", () => {
    const span = timelineSpan([project(null, null)], [], NOW);
    expect(span.start.toISOString().slice(0, 10)).toBe("2026-11-25");
    expect(span.end.toISOString().slice(0, 10)).toBe("2026-11-28");
  });
});

describe("timelinePercent", () => {
  it("places a date by its share of the span, in tenths of a percent", () => {
    const span = timelineSpan([project("2026-11-10", "2026-12-19")], [], NOW);
    expect(timelinePercent(new Date("2026-11-09T00:00:00Z"), span)).toBe(0);
    // the span carries two days of air after the last date, so it does not reach the end
    expect(timelinePercent(new Date("2026-12-19T00:00:00Z"), span)).toBe(95.2);
    const middle = new Date((span.start.getTime() + span.end.getTime()) / 2);
    expect(timelinePercent(middle, span)).toBe(50);
  });
});

describe("timelineMonths", () => {
  it("names each calendar month the span crosses, as wide as its days inside it", () => {
    const span = {
      start: new Date("2026-11-09T00:00:00Z"),
      end: new Date("2027-02-01T00:00:00Z"),
    };
    const months = timelineMonths(span);
    expect(months.map((month) => month.key)).toEqual([
      "2026-11",
      "2026-12",
      "2027-01",
    ]);
    const total = months.reduce((sum, month) => sum + month.percent, 0);
    expect(Math.round(total)).toBe(100);
    // November is cut short at the 9th and January runs whole: so ordered by width
    expect(months[0].percent).toBeLessThan(months[1].percent);
    expect(months[1].percent).toBe(months[2].percent);
  });

  it("gives one month the whole width when the span sits inside it", () => {
    const months = timelineMonths({
      start: new Date("2026-11-25T00:00:00Z"),
      end: new Date("2026-11-28T00:00:00Z"),
    });
    expect(months).toHaveLength(1);
    expect(months[0].key).toBe("2026-11");
    expect(months[0].percent).toBe(100);
  });
});
