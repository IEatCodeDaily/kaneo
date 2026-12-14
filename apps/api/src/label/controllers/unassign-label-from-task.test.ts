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

import { publishEvent } from "../../events";
import { removeLabelFromGitHub } from "../../plugins/github/utils/sync-label-to-github";
import unassignLabelFromTask from "./unassign-label-from-task";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("unassignLabelFromTask parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the label does not exist", async () => {
    state.set(fakeDb({ query: { labelTable: { first: undefined } } }));
    const error = await failureOf(() => unassignLabelFromTask("missing", "u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Label not found");
  });

  it("400s when the label is not assigned to a task", async () => {
    state.set(
      fakeDb({
        query: { labelTable: { first: { id: "label-1", taskId: null } } },
      }),
    );
    const error = await failureOf(() => unassignLabelFromTask("label-1", "u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Label is not assigned to a task");
  });

  it("404s when the label's task is gone", async () => {
    state.set(
      fakeDb({
        query: { labelTable: { first: { id: "label-1", taskId: "t1" } } },
        selectQueue: [[]],
      }),
    );
    const error = await failureOf(() => unassignLabelFromTask("label-1", "u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("500s when the detach affects no rows", async () => {
    state.set(
      fakeDb({
        query: { labelTable: { first: { id: "label-1", taskId: "t1" } } },
        selectQueue: [[{ id: "t1", boardId: "b1", organizationId: "o1" }]],
        returningRows: [],
      }),
    );
    const error = await failureOf(() => unassignLabelFromTask("label-1", "u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to detach label from task");
  });

  it("detaches, removes the provider label, publishes with the old taskId", async () => {
    const updatedLabel = { id: "label-1", taskId: null, name: "bug" };
    state.set(
      fakeDb({
        query: {
          labelTable: { first: { id: "label-1", taskId: "t1", name: "bug" } },
        },
        selectQueue: [[{ id: "t1", boardId: "b1", organizationId: "o1" }]],
        returningRows: [updatedLabel],
      }),
    );
    const unassigned = await unassignLabelFromTask("label-1", "u1");
    expect(unassigned).toEqual(updatedLabel);
    expect(removeLabelFromGitHub).toHaveBeenCalledWith("t1", "bug");
    expect(publishEvent).toHaveBeenCalledWith(
      "task.label_unassigned",
      expect.objectContaining({ taskId: "t1", userId: "u1" }),
    );
  });
});
