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

vi.mock("../../events", () => ({
  publishEvent: vi.fn(async () => undefined),
}));

import { publishEvent } from "../../events";
import createTimeEntry from "./create-time-entry";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const entryRow = {
  id: "te1",
  taskId: "t1",
  userId: "u1",
  description: "",
  startTime: new Date("2026-01-01T10:00:00Z"),
  endTime: null,
  duration: 0,
};

describe("createTimeEntry parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("500s when the insert resolves empty", async () => {
    state.set(fakeDb({ returningRows: [], selectQueue: [[]] }));
    const error = await failureOf(() =>
      createTimeEntry({
        taskId: "t1",
        userId: "u1",
        startTime: new Date("2026-01-01T10:00:00Z"),
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to create time entry");
  });

  it("creates the entry and publishes time-entry.created", async () => {
    state.set(
      fakeDb({
        returningRows: [entryRow],
        selectQueue: [[{ userId: "owner", title: "Fix it" }]],
      }),
    );
    const result = await createTimeEntry({
      taskId: "t1",
      userId: "u1",
      startTime: new Date("2026-01-01T10:00:00Z"),
    });
    expect(result).toEqual(entryRow);
    expect(publishEvent).toHaveBeenCalledWith("time-entry.created", {
      timeEntryId: "te1",
      taskId: "t1",
      userId: "u1",
      type: "create",
      content: "started time tracking",
      taskOwnerId: "owner",
      taskTitle: "Fix it",
    });
  });

  it("publishes with nulls when the task is missing", async () => {
    state.set(fakeDb({ returningRows: [entryRow], selectQueue: [[]] }));
    await createTimeEntry({
      taskId: "t-missing",
      userId: "u1",
      startTime: new Date("2026-01-01T10:00:00Z"),
    });
    expect(publishEvent).toHaveBeenCalledWith(
      "time-entry.created",
      expect.objectContaining({ taskOwnerId: undefined, taskTitle: undefined }),
    );
  });
});
