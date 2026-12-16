import { describe, expect, it } from "vitest";
import { isReminderDue } from "./reminder-timing";

describe("isReminderDue", () => {
  const now = new Date("2026-01-01T12:00:00Z");

  it("is due inside the window after the lead-time target", () => {
    expect(
      isReminderDue({
        dueDate: new Date("2026-01-01T13:55:00Z"),
        leadTimeMinutes: 120,
        now,
      }),
    ).toBe(true);
  });

  it("is not due before the lead-time target", () => {
    expect(
      isReminderDue({
        dueDate: new Date("2026-01-01T14:01:00Z"),
        leadTimeMinutes: 120,
        now,
      }),
    ).toBe(false);
  });

  it("is not due after the 10-minute window", () => {
    expect(
      isReminderDue({
        dueDate: new Date("2026-01-01T13:49:00Z"),
        leadTimeMinutes: 120,
        now,
      }),
    ).toBe(false);
  });
});
