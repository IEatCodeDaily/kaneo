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
import deleteTaskRelation from "./delete-task-relation";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("deleteTaskRelation parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the relation does not exist", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() => deleteTaskRelation("nope", "u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task relation not found");
  });

  it("deletes, publishes with the source board, and returns the relation", async () => {
    const relation = {
      id: "rel-1",
      sourceTaskId: "t1",
      targetTaskId: "t2",
      relationType: "blocks",
    };
    state.set(
      fakeDb({
        selectQueue: [
          [{ sourceTaskId: "t1", targetTaskId: "t2" }],
          [{ boardId: "b1" }],
        ],
        returningRows: [relation],
      }),
    );
    const deleted = await deleteTaskRelation("rel-1", "u1");
    expect(deleted).toEqual(relation);
    expect(publishEvent).toHaveBeenCalledWith(
      "task-relation.deleted",
      expect.objectContaining({ taskId: "t1", boardId: "b1", userId: "u1" }),
    );
  });

  it("skips the event when the source task no longer exists", async () => {
    const relation = { id: "rel-1", sourceTaskId: "t1", targetTaskId: "t2" };
    state.set(
      fakeDb({
        selectQueue: [[{ sourceTaskId: "gone", targetTaskId: "t2" }], []],
        returningRows: [relation],
      }),
    );
    const deleted = await deleteTaskRelation("rel-1", "u1");
    expect(deleted).toEqual(relation);
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("404s when the delete affects no rows", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ sourceTaskId: "t1", targetTaskId: "t2" }], []],
        returningRows: [],
      }),
    );
    const error = await failureOf(() => deleteTaskRelation("rel-1", "u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task relation not found");
  });
});
