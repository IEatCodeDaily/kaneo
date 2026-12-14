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

vi.mock("../../plugins/github/utils/sync-label-to-github", () => ({
  syncLabelToGitHub: vi.fn(async () => undefined),
  removeLabelFromGitHub: vi.fn(async () => undefined),
}));

vi.mock("../../plugins/gitea/utils/sync-label-to-gitea", () => ({
  syncLabelToGitea: vi.fn(async () => undefined),
  removeLabelFromGitea: vi.fn(async () => undefined),
}));

import { publishEvent } from "../../events";
import { removeLabelFromGitHub } from "../../plugins/github/utils/sync-label-to-github";
import assignLabelToTask from "./assign-label-to-task";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("assignLabelToTask parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the label does not exist", async () => {
    state.set(fakeDb({ query: { labelTable: { first: undefined } } }));
    const error = await failureOf(() =>
      assignLabelToTask("missing", "t1", "u1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Label not found");
  });

  it("404s when the task does not exist", async () => {
    state.set(
      fakeDb({
        query: { labelTable: { first: { id: "label-1" } } },
        selectQueue: [[]],
      }),
    );
    const error = await failureOf(() =>
      assignLabelToTask("label-1", "missing", "u1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("400s when label and task organizations differ", async () => {
    state.set(
      fakeDb({
        query: {
          labelTable: { first: { id: "label-1", organizationId: "o1" } },
        },
        selectQueue: [[{ id: "t1", boardId: "b1", organizationId: "other" }]],
      }),
    );
    const error = await failureOf(() =>
      assignLabelToTask("label-1", "t1", "u1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "Label and task must belong to the same organization",
    );
  });

  it("500s when the attach affects no rows", async () => {
    state.set(
      fakeDb({
        query: { labelTable: { first: { id: "label-1" } } },
        selectQueue: [[{ id: "t1", boardId: "b1", organizationId: "o1" }]],
        returningRows: [],
      }),
    );
    const error = await failureOf(() =>
      assignLabelToTask("label-1", "t1", "u1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to attach label to task");
  });

  it("attaches, cleans up the old task's providers, syncs the new one, publishes", async () => {
    const updatedLabel = {
      id: "label-1",
      taskId: "t2",
      name: "bug",
      color: "#f00",
    };
    state.set(
      fakeDb({
        query: {
          labelTable: { first: { id: "label-1", taskId: "t1", name: "bug" } },
        },
        selectQueue: [[{ id: "t2", boardId: "b1", organizationId: "o1" }]],
        returningRows: [updatedLabel],
      }),
    );
    const assigned = await assignLabelToTask("label-1", "t2", "u1");
    expect(assigned).toEqual(updatedLabel);
    expect(removeLabelFromGitHub).toHaveBeenCalledWith("t1", "bug");
    expect(publishEvent).toHaveBeenCalledWith(
      "task.label_assigned",
      expect.objectContaining({ taskId: "t2", userId: "u1" }),
    );
  });
});
