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
import raiseTaskFlag from "./raise-task-flag";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const flagRow = {
  id: "flag1",
  taskId: "t1",
  flagTypeId: "ft1",
  targetUserId: "u2",
  targetTeamId: null,
  note: "check this",
};

describe("raiseTaskFlag parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("400s when the flag targets both or neither of user and team", async () => {
    const error = await failureOf(() =>
      raiseTaskFlag({
        taskId: "t1",
        flagTypeId: "ft1",
        flaggedBy: "u1",
        targetUserId: "u2",
        targetTeamId: "team1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "A flag must target exactly one of targetUserId or targetTeamId",
    );
  });

  it("404s when the task does not exist", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      raiseTaskFlag({
        taskId: "t-missing",
        flagTypeId: "ft1",
        flaggedBy: "u1",
        targetUserId: "u2",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("404s when the flag type is not on the task's board", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ id: "t1", boardId: "b1", organizationId: "o1" }], []],
      }),
    );
    const error = await failureOf(() =>
      raiseTaskFlag({
        taskId: "t1",
        flagTypeId: "ft-other-board",
        flaggedBy: "u1",
        targetUserId: "u2",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Flag type not found on this board");
  });

  it("409s when the same flag type is already active for the target", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "t1", boardId: "b1", organizationId: "o1" }],
          [{ id: "ft1", name: "Blocked" }],
          [{ id: "flag-existing" }],
        ],
      }),
    );
    const error = await failureOf(() =>
      raiseTaskFlag({
        taskId: "t1",
        flagTypeId: "ft1",
        flaggedBy: "u1",
        targetUserId: "u2",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe("This flag is already active for that target");
  });

  it("500s when the insert resolves empty", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "t1", boardId: "b1", organizationId: "o1" }],
          [{ id: "ft1", name: "Blocked" }],
          [],
        ],
        returningRows: [],
      }),
    );
    const error = await failureOf(() =>
      raiseTaskFlag({
        taskId: "t1",
        flagTypeId: "ft1",
        flaggedBy: "u1",
        targetUserId: "u2",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to raise flag");
  });

  it("raises the flag and publishes task.flag_raised", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "t1", boardId: "b1", organizationId: "o1" }],
          [
            {
              id: "ft1",
              name: "Blocked",
              color: "#ef4444",
              icon: "ban",
            },
          ],
          [],
        ],
        returningRows: [flagRow],
      }),
    );
    const result = await raiseTaskFlag({
      taskId: "t1",
      flagTypeId: "ft1",
      flaggedBy: "u1",
      targetUserId: "u2",
      note: "check this",
    });
    expect(result).toEqual(flagRow);
    expect(publishEvent).toHaveBeenCalledWith("task.flag_raised", {
      boardId: "b1",
      taskId: "t1",
      userId: "u1",
      type: "flag_raised",
      flagId: "flag1",
      flagTypeId: "ft1",
      flagTypeName: "Blocked",
      flagTypeColor: "#ef4444",
      flagTypeIcon: "ban",
      targetUserId: "u2",
      targetTeamId: null,
      note: "check this",
    });
  });
});
