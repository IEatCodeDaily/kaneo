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

vi.mock("../../storage/cleanup-assets", () => ({
  deleteOrphanedAssets: vi.fn(async () => undefined),
}));

import { publishEvent } from "../../events";
import { deleteOrphanedAssets } from "../../storage/cleanup-assets";
import updateComment from "./update-comment";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const existing = {
  id: "a1",
  content: "old text",
  editHistory: [
    { content: "older", editedAt: "2026-01-01T00:00:00Z", userId: "u9" },
  ],
  taskId: "t1",
};

describe("updateComment parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the comment does not exist or is not authored by the user", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      updateComment("u1", "a-missing", "new"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Comment not found or you are not the author");
  });

  it("404s when the update resolves empty", async () => {
    state.set(fakeDb({ selectQueue: [[existing]], returningRows: [] }));
    const error = await failureOf(() => updateComment("u1", "a1", "new"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Comment not found or you are not the author");
  });

  it("updates, publishes and schedules orphan cleanup", async () => {
    const updated = { ...existing, content: "new text" };
    state.set(
      fakeDb({
        selectQueue: [[existing], [{ boardId: "b1" }]],
        returningRows: [updated],
      }),
    );
    const result = await updateComment("u1", "a1", "new text");
    expect(result).toEqual(updated);
    expect(publishEvent).toHaveBeenCalledWith(
      "comment.updated",
      expect.objectContaining({ id: "a1", boardId: "b1", userId: "u1" }),
    );
    expect(deleteOrphanedAssets).toHaveBeenCalledWith("old text", "new text", {
      taskId: "t1",
    });
  });

  it("skips publishEvent when the task is missing", async () => {
    const updated = { ...existing, content: "new text" };
    state.set(
      fakeDb({
        selectQueue: [[existing], []],
        returningRows: [updated],
      }),
    );
    const result = await updateComment("u1", "a1", "new text");
    expect(result).toEqual(updated);
    expect(publishEvent).not.toHaveBeenCalled();
    expect(vi.mocked(deleteOrphanedAssets).mock.calls).toHaveLength(1);
  });
});
