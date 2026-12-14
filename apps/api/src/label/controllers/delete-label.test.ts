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
import { removeLabelFromGitea } from "../../plugins/gitea/utils/sync-label-to-gitea";
import { removeLabelFromGitHub } from "../../plugins/github/utils/sync-label-to-github";
import deleteLabel from "./delete-label";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("deleteLabel parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the label does not exist", async () => {
    state.set(fakeDb({ query: { labelTable: { first: undefined } } }));
    const error = await failureOf(() => deleteLabel("missing", "u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Label not found");
  });

  it("404s when the label's task is gone (task-level label)", async () => {
    state.set(
      fakeDb({
        query: { labelTable: { first: { id: "label-1", taskId: "t1" } } },
        selectQueue: [[]],
      }),
    );
    const error = await failureOf(() => deleteLabel("label-1", "u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("deletes a task-level label, removes it from GitHub, and publishes", async () => {
    const deletedLabel = { id: "label-1", taskId: "t1", name: "bug" };
    state.set(
      fakeDb({
        query: { labelTable: { first: { id: "label-1", taskId: "t1" } } },
        selectQueue: [[{ id: "t1", boardId: "b1", organizationId: "o1" }]],
        returningRows: [deletedLabel],
      }),
    );
    const deleted = await deleteLabel("label-1", "u1");
    expect(deleted).toEqual(deletedLabel);
    expect(removeLabelFromGitHub).toHaveBeenCalledWith("t1", "bug");
    expect(publishEvent).toHaveBeenCalledWith(
      "task.label_deleted",
      expect.objectContaining({ taskId: "t1", boardId: "b1", userId: "u1" }),
    );
  });

  it("400s when an org-level label has no organizationId", async () => {
    state.set(
      fakeDb({
        query: {
          labelTable: {
            first: { id: "label-1", taskId: null, organizationId: null },
          },
        },
      }),
    );
    const error = await failureOf(() => deleteLabel("label-1", "u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Label has no organization");
  });

  it("cascades an org-level delete to task-level copies and publishes per affected task", async () => {
    const deletedLabel = {
      id: "label-1",
      taskId: null,
      name: "bug",
      organizationId: "o1",
    };
    const affected = [
      {
        label: { id: "l2", taskId: "t1", name: "bug" },
        taskId: "t1",
        boardId: "b1",
        organizationId: "o1",
      },
      {
        label: { id: "l3", taskId: "t2", name: "bug" },
        taskId: "t2",
        boardId: "b2",
        organizationId: "o1",
      },
    ];
    state.set(
      fakeDb({
        query: {
          labelTable: {
            first: { id: "label-1", taskId: null, organizationId: "o1" },
          },
        },
        returningRows: [deletedLabel],
        selectQueue: [affected],
      }),
    );
    const deleted = await deleteLabel("label-1", "u1");
    expect(deleted).toEqual(deletedLabel);
    expect(removeLabelFromGitHub).toHaveBeenCalledTimes(2);
    expect(removeLabelFromGitea).toHaveBeenCalledTimes(2);
    expect(publishEvent).toHaveBeenCalledTimes(2);
    expect(publishEvent).toHaveBeenCalledWith(
      "task.label_deleted",
      expect.objectContaining({ taskId: "t2", boardId: "b2", userId: "u1" }),
    );
  });

  it("404s when the delete affects no rows", async () => {
    state.set(
      fakeDb({
        query: { labelTable: { first: { id: "label-1", taskId: "t1" } } },
        selectQueue: [[{ id: "t1", boardId: "b1", organizationId: "o1" }]],
        returningRows: [],
      }),
    );
    const error = await failureOf(() => deleteLabel("label-1", "u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Label not found");
  });
});
