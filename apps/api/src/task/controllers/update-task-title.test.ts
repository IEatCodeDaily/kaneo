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
import updateTaskTitle from "./update-task-title";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("updateTaskTitle parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the task does not exist", async () => {
    state.set(fakeDb({ query: { taskTable: { first: undefined } } }));
    const error = await failureOf(() =>
      updateTaskTitle({ id: "missing", title: "T", currentUserId: "u1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("returns the task unchanged when the title is identical", async () => {
    const existing = { id: "t1", title: "Same", boardId: "b1" };
    state.set(fakeDb({ query: { taskTable: { first: existing } } }));
    expect(
      await updateTaskTitle({ id: "t1", title: "Same", currentUserId: "u1" }),
    ).toEqual(existing);
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("500s when the transactional update affects no rows", async () => {
    state.set(
      fakeDb({
        query: {
          taskTable: { first: { id: "t1", title: "Old", boardId: "b1" } },
        },
        returningRows: [],
      }),
    );
    const error = await failureOf(() =>
      updateTaskTitle({ id: "t1", title: "New", currentUserId: "u1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to update task title");
  });

  it("renames and publishes title_changed", async () => {
    const updated = { id: "t1", title: "New", boardId: "b1" };
    state.set(
      fakeDb({
        query: {
          taskTable: { first: { id: "t1", title: "Old", boardId: "b1" } },
        },
        returningRows: [updated],
      }),
    );
    expect(
      await updateTaskTitle({ id: "t1", title: "New", currentUserId: "u1" }),
    ).toEqual(updated);
    expect(publishEvent).toHaveBeenCalledWith(
      "task.title_changed",
      expect.objectContaining({ oldTitle: "Old", newTitle: "New" }),
    );
  });
});
