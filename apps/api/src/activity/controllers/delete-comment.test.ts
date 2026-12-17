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
import deleteComment from "./delete-comment";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const existing = { id: "a1", content: "old text", taskId: "t1" };
const deletedRow = { ...existing, deletedAt: null };

describe("deleteComment parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the comment does not exist or is not authored by the user", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() => deleteComment("u1", "a-missing"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Comment not found or you are not the author");
  });

  it("404s when the delete resolves empty", async () => {
    state.set(fakeDb({ selectQueue: [[existing]], returningRows: [] }));
    const error = await failureOf(() => deleteComment("u1", "a1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Comment not found or you are not the author");
  });

  it("deletes, publishes and schedules orphan cleanup", async () => {
    state.set(
      fakeDb({
        selectQueue: [[existing], [{ boardId: "b1" }]],
        returningRows: [deletedRow],
      }),
    );
    const result = await deleteComment("u1", "a1");
    expect(result).toEqual(deletedRow);
    expect(publishEvent).toHaveBeenCalledWith(
      "comment.deleted",
      expect.objectContaining({ id: "a1", boardId: "b1", userId: "u1" }),
    );
    expect(deleteOrphanedAssets).toHaveBeenCalledWith("old text", null, {
      taskId: "t1",
    });
  });

  it("skips publishEvent when the task is missing but still cleans up", async () => {
    state.set(
      fakeDb({
        selectQueue: [[existing], []],
        returningRows: [deletedRow],
      }),
    );
    const result = await deleteComment("u1", "a1");
    expect(result).toEqual(deletedRow);
    expect(publishEvent).not.toHaveBeenCalled();
    expect(vi.mocked(deleteOrphanedAssets).mock.calls).toHaveLength(1);
  });
});
