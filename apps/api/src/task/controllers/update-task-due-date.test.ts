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
import updateTaskDueDate from "./update-task-due-date";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("updateTaskDueDate parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the task does not exist", async () => {
    state.set(fakeDb({ query: { taskTable: { first: undefined } } }));
    const error = await failureOf(() =>
      updateTaskDueDate({ id: "missing", dueDate: null, currentUserId: "u1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("500s when the update affects no rows", async () => {
    state.set(
      fakeDb({
        query: { taskTable: { first: { id: "t1", dueDate: null } } },
        returningRows: [],
      }),
    );
    const error = await failureOf(() =>
      updateTaskDueDate({
        id: "t1",
        dueDate: new Date("2026-03-01T00:00:00Z"),
        currentUserId: "u1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to update task due date");
  });

  it("clears reminders, updates, and publishes", async () => {
    const due = new Date("2026-03-01T00:00:00Z");
    const updated = { id: "t1", boardId: "b1", dueDate: due, title: "T" };
    state.set(
      fakeDb({
        query: { taskTable: { first: { id: "t1", dueDate: null } } },
        returningRows: [updated],
      }),
    );
    expect(
      await updateTaskDueDate({ id: "t1", dueDate: due, currentUserId: "u1" }),
    ).toEqual(updated);
    expect(publishEvent).toHaveBeenCalledWith(
      "task.due_date_changed",
      expect.objectContaining({ newDueDate: due, userId: "u1" }),
    );
  });
});
