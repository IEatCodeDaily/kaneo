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
import createLabel from "./create-label";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const labelRow = { id: "label-1", name: "bug", color: "#f00", taskId: "t1" };

describe("createLabel parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the task for a task-level label does not exist", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      createLabel("bug", "#f00", "t-missing", "o1", "u1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("404s when the task belongs to another organization", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ id: "t1", boardId: "b1", organizationId: "other" }]],
      }),
    );
    const error = await failureOf(() =>
      createLabel("bug", "#f00", "t1", "o1", "u1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("creates a task-level label, fires provider syncs, and publishes", async () => {
    const task = { id: "t1", boardId: "b1", organizationId: "o1" };
    state.set(
      fakeDb({
        selectQueue: [[task]],
        returningRows: [labelRow],
      }),
    );
    const created = await createLabel("bug", "#f00", "t1", "o1", "u1");
    expect(created).toEqual(labelRow);
    expect(publishEvent).toHaveBeenCalledWith(
      "task.label_created",
      expect.objectContaining({ taskId: "t1", boardId: "b1", userId: "u1" }),
    );
  });

  it("falls back to the existing label when the insert conflicts (task-level)", async () => {
    const task = { id: "t1", boardId: "b1", organizationId: "o1" };
    state.set(
      fakeDb({
        selectQueue: [[task]],
        returningRows: [],
        query: { labelTable: { first: labelRow } },
      }),
    );
    const created = await createLabel("bug", "#f00", "t1", "o1", "u1");
    expect(created).toEqual(labelRow);
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("rejects with the legacy naked error when neither insert nor fallback resolves (task-level)", async () => {
    const task = { id: "t1", boardId: "b1", organizationId: "o1" };
    state.set(
      fakeDb({
        selectQueue: [[task]],
        returningRows: [],
        query: { labelTable: { first: undefined } },
      }),
    );
    const error = await failureOf(() =>
      createLabel("bug", "#f00", "t1", "o1", "u1"),
    );
    expect(error?.message).toBe("Failed to create or resolve label");
  });

  it("creates an organization-level label", async () => {
    const orgLabel = { ...labelRow, taskId: null, organizationId: "o1" };
    state.set(fakeDb({ returningRows: [orgLabel] }));
    const created = await createLabel("bug", "#f00", undefined, "o1", "u1");
    expect(created).toEqual(orgLabel);
  });

  it("rejects with the legacy naked error when an org-level insert cannot resolve", async () => {
    state.set(
      fakeDb({
        returningRows: [],
        query: { labelTable: { first: undefined } },
      }),
    );
    const error = await failureOf(() =>
      createLabel("bug", "#f00", undefined, "o1", "u1"),
    );
    expect(error?.message).toBe("Failed to create or resolve label");
  });
});
