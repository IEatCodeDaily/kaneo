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

vi.mock("../../project/publish-project-ticket-updates", () => ({
  publishProjectTicketUpdates: vi.fn(async () => undefined),
}));

import { publishEvent } from "../../events";
import updateTaskStatus from "./update-task-status";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const taskRow = {
  id: "t1",
  title: "T",
  boardId: "b1",
  status: "to-do",
  userId: "u9",
  descriptionHistory: [],
};

describe("updateTaskStatus parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the task does not exist", async () => {
    state.set(fakeDb({ query: { taskTable: { first: undefined } } }));
    const error = await failureOf(() =>
      updateTaskStatus({ id: "missing", status: "done", currentUserId: "u1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("400s on a status that is not one of the board's", async () => {
    state.set(
      fakeDb({
        query: { taskTable: { first: taskRow } },
        selectQueue: [[]],
      }),
    );
    const error = await failureOf(() =>
      updateTaskStatus({ id: "t1", status: "nope", currentUserId: "u1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      'Invalid status "nope". Valid statuses for this board: ',
    );
  });

  it("500s when the update affects no rows", async () => {
    state.set(
      fakeDb({
        query: {
          taskTable: { first: taskRow },
          columnTable: { first: { id: "c1", isFinal: true } },
        },
        selectQueue: [[{ slug: "done" }], [{ isFinal: false }]],
        returningRows: [],
      }),
    );
    const error = await failureOf(() =>
      updateTaskStatus({ id: "t1", status: "done", currentUserId: "u1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to update task status");
  });

  it("moves the task and publishes status_changed + refresh", async () => {
    const updated = { ...taskRow, status: "done", columnId: "c1", title: "T" };
    state.set(
      fakeDb({
        query: {
          taskTable: { first: taskRow },
          columnTable: { first: { id: "c1", isFinal: true } },
        },
        selectQueue: [[{ slug: "done" }], [{ isFinal: false }]],
        returningRows: [updated],
      }),
    );
    const result = await updateTaskStatus({
      id: "t1",
      status: "done",
      currentUserId: "u1",
    });
    expect(result.status).toBe("done");
    expect(publishEvent).toHaveBeenCalledWith(
      "task.status_changed",
      expect.objectContaining({ oldStatus: "to-do", newStatus: "done" }),
    );
    expect(publishEvent).toHaveBeenCalledWith(
      "task-relation.refresh",
      expect.objectContaining({ boardId: "b1" }),
    );
  });
});
