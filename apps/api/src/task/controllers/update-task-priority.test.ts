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
import updateTaskPriority from "./update-task-priority";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("updateTaskPriority parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the task does not exist", async () => {
    state.set(fakeDb({ query: { taskTable: { first: undefined } } }));
    const error = await failureOf(() =>
      updateTaskPriority({
        id: "missing",
        priority: "high",
        currentUserId: "u1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("500s when the update affects no rows", async () => {
    state.set(
      fakeDb({
        query: { taskTable: { first: { id: "t1", priority: "low" } } },
        returningRows: [],
      }),
    );
    const error = await failureOf(() =>
      updateTaskPriority({ id: "t1", priority: "high", currentUserId: "u1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to update task priority");
  });

  it("updates and publishes the change", async () => {
    const updated = { id: "t1", boardId: "b1", priority: "high", title: "T" };
    state.set(
      fakeDb({
        query: { taskTable: { first: { id: "t1", priority: "low" } } },
        returningRows: [updated],
      }),
    );
    expect(
      await updateTaskPriority({
        id: "t1",
        priority: "high",
        currentUserId: "u1",
      }),
    ).toEqual(updated);
    expect(publishEvent).toHaveBeenCalledWith(
      "task.priority_changed",
      expect.objectContaining({ oldPriority: "low", newPriority: "high" }),
    );
  });
});
