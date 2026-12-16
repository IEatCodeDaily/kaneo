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
import resolveTaskFlag from "./resolve-task-flag";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const activeFlag = {
  id: "flag1",
  taskId: "t1",
  flagTypeId: "ft1",
  resolvedAt: null,
  targetUserId: "u2",
  targetTeamId: null,
};

describe("resolveTaskFlag parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the flag does not exist", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      resolveTaskFlag("flag-missing", "u1", "done"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Flag not found");
  });

  it("409s when the flag is already resolved", async () => {
    state.set(
      fakeDb({ selectQueue: [[{ ...activeFlag, resolvedAt: new Date() }]] }),
    );
    const error = await failureOf(() => resolveTaskFlag("flag1", "u1", "done"));
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe("Flag is already resolved");
  });

  it("409s when the guarded update resolves empty", async () => {
    state.set(fakeDb({ selectQueue: [[activeFlag]], returningRows: [] }));
    const error = await failureOf(() => resolveTaskFlag("flag1", "u1", "done"));
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe("Flag is already resolved");
  });

  it("resolves, publishes with the flag type face, and returns the row", async () => {
    const resolved = {
      ...activeFlag,
      resolvedAt: new Date("2026-01-02T00:00:00Z"),
      resolvedBy: "u1",
    };
    state.set(
      fakeDb({
        selectQueue: [
          [activeFlag],
          [{ id: "t1", boardId: "b1" }],
          [{ name: "Blocked", color: "#ef4444", icon: "ban" }],
        ],
        returningRows: [resolved],
      }),
    );
    const result = await resolveTaskFlag("flag1", "u1", "done");
    expect(result).toEqual(resolved);
    expect(publishEvent).toHaveBeenCalledWith("task.flag_resolved", {
      boardId: "b1",
      taskId: "t1",
      userId: "u1",
      type: "flag_resolved",
      flagId: "flag1",
      flagTypeId: "ft1",
      flagTypeName: "Blocked",
      flagTypeColor: "#ef4444",
      flagTypeIcon: "ban",
      resolvedBy: "u1",
      resolveNote: "done",
      targetUserId: "u2",
      targetTeamId: null,
    });
  });
});
