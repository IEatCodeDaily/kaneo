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
import updateTaskAssignee from "./update-task-assignee";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const base = {
  id: "t1",
  userId: null,
  teamId: null,
  boardId: "b1",
  title: "T",
};

const call = (over: Partial<Parameters<typeof updateTaskAssignee>[0]> = {}) =>
  updateTaskAssignee({
    id: "t1",
    userId: null,
    teamId: null,
    currentUserId: "u1",
    organizationId: "o1",
    ...over,
  });

describe("updateTaskAssignee parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("400s when both a user and a team are given", async () => {
    const error = await failureOf(() =>
      call({ userId: "u2", teamId: "team1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "A task can only be assigned to one user or team",
    );
  });

  it("404s an unknown task", async () => {
    state.set(fakeDb({ query: { taskTable: { first: undefined } } }));
    const error = await failureOf(() => call({ userId: "u2" }));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("400s a user outside the organization", async () => {
    state.set(
      fakeDb({
        query: { taskTable: { first: base } },
        select: [],
      }),
    );
    const error = await failureOf(() => call({ userId: "outsider" }));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("User does not belong to the organization");
  });

  it("400s a team outside the organization", async () => {
    state.set(
      fakeDb({
        query: { taskTable: { first: base } },
        select: [],
      }),
    );
    const error = await failureOf(() => call({ teamId: "team1" }));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Team does not belong to the organization");
  });

  it("returns the task unchanged when the assignee is identical", async () => {
    state.set(
      fakeDb({
        query: { taskTable: { first: { ...base, userId: "u2" } } },
        select: [{ name: "Bob" }],
      }),
    );
    await expect(call({ userId: "u2" })).resolves.toMatchObject({
      id: "t1",
      userId: "u2",
    });
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("unassigns and publishes task.unassigned", async () => {
    const updated = { ...base, title: "T" };
    state.set(
      fakeDb({
        query: { taskTable: { first: { ...base, userId: "u2" } } },
        returningRows: [updated],
      }),
    );
    await expect(call()).resolves.toBe(updated);
    expect(publishEvent).toHaveBeenCalledWith(
      "task.unassigned",
      expect.objectContaining({ taskId: "t1" }),
    );
  });

  it("assigns a user, follows them, and publishes assignee_changed", async () => {
    const updated = { ...base, userId: "u2", title: "T" };
    state.set(
      fakeDb({
        query: { taskTable: { first: base } },
        select: [{ name: "Bob" }],
        returningRows: [updated],
      }),
    );
    await expect(call({ userId: "u2" })).resolves.toBe(updated);
    expect(publishEvent).toHaveBeenCalledWith(
      "task.assignee_changed",
      expect.objectContaining({
        taskId: "t1",
        newAssignee: "Bob",
        newAssigneeId: "u2",
      }),
    );
  });
});
