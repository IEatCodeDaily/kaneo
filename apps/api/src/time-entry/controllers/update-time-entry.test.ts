import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const state = vi.hoisted(() => {
  const holder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
  };
});

vi.mock("../../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.get();
    },
    getDatabase: state.get,
  };
});

import updateTimeEntry from "./update-time-entry";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("updateTimeEntry parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the entry does not exist", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      updateTimeEntry({
        timeEntryId: "te-missing",
        startTime: new Date("2026-01-01T10:00:00Z"),
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Time entry not found");
  });

  it("400s when the start time is after the end time", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              id: "te1",
              startTime: new Date("2026-01-01T08:00:00Z"),
              endTime: new Date("2026-01-01T09:00:00Z"),
            },
          ],
        ],
      }),
    );
    const error = await failureOf(() =>
      updateTimeEntry({
        timeEntryId: "te1",
        startTime: new Date("2026-01-01T10:00:00Z"),
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "Start time cannot be after end time. Please adjust the time range.",
    );
  });

  it("updates and returns the row", async () => {
    const updated = {
      id: "te1",
      startTime: new Date("2026-01-01T10:00:00Z"),
      endTime: new Date("2026-01-01T11:00:00Z"),
      duration: 3600,
    };
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              id: "te1",
              startTime: new Date("2026-01-01T08:00:00Z"),
              endTime: new Date("2026-01-01T11:00:00Z"),
            },
          ],
        ],
        returningRows: [updated],
      }),
    );
    const result = await updateTimeEntry({
      timeEntryId: "te1",
      startTime: new Date("2026-01-01T10:00:00Z"),
      description: "updated",
    });
    expect(result).toEqual(updated);
  });
});
