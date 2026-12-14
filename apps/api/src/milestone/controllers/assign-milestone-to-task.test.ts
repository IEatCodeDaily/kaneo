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

import assignMilestoneToTask, {
  collectSubtaskDescendants,
  resolvePropagationTargets,
} from "./assign-milestone-to-task";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("collectSubtaskDescendants", () => {
  it("walks the subtask graph nearest-first and excludes the root", () => {
    const edges = [
      { sourceTaskId: "t1", targetTaskId: "t2" },
      { sourceTaskId: "t2", targetTaskId: "t3" },
    ];
    expect(collectSubtaskDescendants(edges, "t1")).toEqual(["t2", "t3"]);
  });

  it("terminates on a corrupt cyclic graph", () => {
    const edges = [
      { sourceTaskId: "t1", targetTaskId: "t2" },
      { sourceTaskId: "t2", targetTaskId: "t1" },
    ];
    expect(collectSubtaskDescendants(edges, "t1")).toEqual(["t2"]);
  });
});

describe("resolvePropagationTargets", () => {
  it("keeps the root and only same-board descendants", () => {
    const targets = resolvePropagationTargets({
      edges: [
        { sourceTaskId: "t1", targetTaskId: "t2" },
        { sourceTaskId: "t2", targetTaskId: "t3" },
      ],
      rootId: "t1",
      boardId: "b1",
      boardIdOf: new Map([
        ["t2", "b1"],
        ["t3", "b2"],
      ]),
    });
    expect(targets).toEqual(["t1", "t2"]);
  });
});

describe("assignMilestoneToTask parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the task is not on the board", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      assignMilestoneToTask("b1", "t1", null),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found on this board");
  });

  it("404s when the task lives on another board", async () => {
    state.set(
      fakeDb({ selectQueue: [[{ id: "t1", boardId: "b2" }]] }),
    );
    const error = await failureOf(() =>
      assignMilestoneToTask("b1", "t1", null),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found on this board");
  });

  it("404s when the milestone does not exist", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "t1", boardId: "b1" }],
          [],
        ],
      }),
    );
    const error = await failureOf(() =>
      assignMilestoneToTask("b1", "t1", "m1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Milestone not found");
  });

  it("400s when the milestone belongs to another board", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "t1", boardId: "b1" }],
          [{ id: "m1", boardId: "b2" }],
        ],
      }),
    );
    const error = await failureOf(() =>
      assignMilestoneToTask("b1", "t1", "m1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Milestone does not belong to the task's board");
  });

  it("clears the milestone and returns the root task", async () => {
    const root = { id: "t1", boardId: "b1", milestoneId: null };
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "t1", boardId: "b1" }],
          [],
        ],
        returningRows: [root],
      }),
    );
    expect(await assignMilestoneToTask("b1", "t1", null)).toEqual(root);
  });

  it("404s when the transaction loses the root task", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "t1", boardId: "b1" }],
          [],
        ],
        returningRows: [{ id: "t9", boardId: "b1" }],
      }),
    );
    const error = await failureOf(() =>
      assignMilestoneToTask("b1", "t1", null),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("propagates through same-board descendants and returns the root", async () => {
    const root = { id: "t1", boardId: "b1", milestoneId: "m1" };
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "t1", boardId: "b1" }],
          [{ id: "m1", boardId: "b1" }],
          // board task ids
          [{ id: "t1" }, { id: "t2" }, { id: "t3" }],
          // subtask edges
          [
            { sourceTaskId: "t1", targetTaskId: "t2" },
            { sourceTaskId: "t2", targetTaskId: "t3" },
          ],
          // descendant board ids (t3 sits elsewhere and must be excluded)
          [
            { id: "t2", boardId: "b1" },
            { id: "t3", boardId: "b2" },
          ],
        ],
        returningRows: [root],
      }),
    );
    expect(await assignMilestoneToTask("b1", "t1", "m1")).toEqual(root);
  });
});
