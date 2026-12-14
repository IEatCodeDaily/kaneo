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
import createTaskRelation from "./create-task-relation";

/** Resolves with the error instead of rejecting, for status/message parity. */
const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("createTaskRelation parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("rejects a self-relation before touching the database", async () => {
    const error = await failureOf(() =>
      createTaskRelation({
        sourceTaskId: "t1",
        targetTaskId: "t1",
        relationType: "blocks",
        userId: "u1",
        organizationId: "o1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "Cannot create a relation between a task and itself",
    );
  });

  it("404s when the source task is missing", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      createTaskRelation({
        sourceTaskId: "missing",
        targetTaskId: "t2",
        relationType: "blocks",
        userId: "u1",
        organizationId: "o1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Source task not found");
  });

  it("404s when the target task is missing", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "t1", boardId: "b1" }], []] }));
    const error = await failureOf(() =>
      createTaskRelation({
        sourceTaskId: "t1",
        targetTaskId: "missing",
        relationType: "blocks",
        userId: "u1",
        organizationId: "o1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Target task not found");
  });

  it("409s when the same relation already exists", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "t1", boardId: "b1" }],
          [{ id: "t2", boardId: "b1" }],
          [{ id: "rel-existing" }],
        ],
      }),
    );
    const error = await failureOf(() =>
      createTaskRelation({
        sourceTaskId: "t1",
        targetTaskId: "t2",
        relationType: "blocks",
        userId: "u1",
        organizationId: "o1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe("This relation already exists");
  });

  it("400s when the subtask would exceed the board's depth limit", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "t1", boardId: "b1" }],
          [{ id: "t2", boardId: "b1" }],
          [],
          [{ subtaskDepthLimit: 1 }],
          [],
        ],
      }),
    );
    const error = await failureOf(() =>
      createTaskRelation({
        sourceTaskId: "t1",
        targetTaskId: "t2",
        relationType: "subtask",
        userId: "u1",
        organizationId: "o1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "Subtask nesting limit reached: this board allows at most 1 level of nested subtasks.",
    );
  });

  it("creates a blocks relation and publishes the event", async () => {
    const relation = {
      id: "rel-1",
      sourceTaskId: "t1",
      targetTaskId: "t2",
      relationType: "blocks",
    };
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "t1", boardId: "b1" }],
          [{ id: "t2", boardId: "b1" }],
          [],
        ],
        returningRows: [relation],
      }),
    );
    const created = await createTaskRelation({
      sourceTaskId: "t1",
      targetTaskId: "t2",
      relationType: "blocks",
      userId: "u1",
      organizationId: "o1",
    });
    expect(created).toEqual(relation);
    expect(publishEvent).toHaveBeenCalledWith(
      "task-relation.created",
      expect.objectContaining({ id: "rel-1", taskId: "t1", boardId: "b1" }),
    );
  });
});
