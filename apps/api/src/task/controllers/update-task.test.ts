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

vi.mock("../../storage/cleanup-assets", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    deleteOrphanedAssets: vi.fn(async () => undefined),
  };
});

import { publishEvent } from "../../events";
import updateTask from "./update-task";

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
  id: "t1",
  description: "old",
  status: "planned",
  boardId: "b1",
};

const statusRow = (slug: string) => ({
  id: `c-${slug}`,
  slug,
  statusType: "unstarted",
  position: 1,
  isFinal: false,
});

describe("updateTask parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s an unknown task", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      updateTask(
        "t1",
        "T",
        "planned",
        undefined,
        undefined,
        "b1",
        "d",
        "low",
        1,
      ),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("rejects a cross-board write with the move-endpoint message", async () => {
    state.set(fakeDb({ selectQueue: [[existing]] }));
    const error = await failureOf(() =>
      updateTask(
        "t1",
        "T",
        "planned",
        undefined,
        undefined,
        "other",
        "d",
        "low",
        1,
      ),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "Use the task move endpoint to move tasks between boards",
    );
  });

  it("rejects a status the board does not have", async () => {
    state.set(
      fakeDb({
        selectQueue: [[existing], [statusRow("planned")]],
        query: { columnTable: { first: statusRow("planned") } },
      }),
    );
    const error = await failureOf(() =>
      updateTask("t1", "T", "nope", undefined, undefined, "b1", "d", "low", 1),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toContain('Invalid status "nope"');
  });

  it("500s when the update affects no rows", async () => {
    state.set(
      fakeDb({
        selectQueue: [[existing], [statusRow("planned")]],
        query: { columnTable: { first: statusRow("planned") } },
        returningRows: [],
      }),
    );
    const error = await failureOf(() =>
      updateTask(
        "t1",
        "T",
        "planned",
        undefined,
        undefined,
        "b1",
        "d",
        "low",
        1,
      ),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to update task");
  });

  it("updates, publishes status_changed + updated on a status change", async () => {
    const updated = { id: "t1", boardId: "b1", status: "done", title: "T" };
    state.set(
      fakeDb({
        selectQueue: [[existing], [statusRow("planned"), statusRow("done")]],
        query: { columnTable: { first: statusRow("done") } },
        returningRows: [updated],
      }),
    );
    await expect(
      updateTask(
        "t1",
        "T",
        "done",
        undefined,
        undefined,
        "b1",
        "old",
        "low",
        1,
        "u9",
        "u1",
      ),
    ).resolves.toBe(updated);
    expect(publishEvent).toHaveBeenCalledWith(
      "task.status_changed",
      expect.objectContaining({ taskId: "t1", newStatus: "done" }),
    );
    expect(publishEvent).toHaveBeenCalledWith("task-relation.refresh", {
      boardId: "b1",
      userId: "u1",
    });
    expect(publishEvent).toHaveBeenCalledWith(
      "task.updated",
      expect.objectContaining({ taskId: "t1" }),
    );
  });

  it("skips status_changed when the status is unchanged", async () => {
    const updated = { id: "t1", boardId: "b1", status: "planned", title: "T" };
    state.set(
      fakeDb({
        selectQueue: [[existing], [statusRow("planned")]],
        query: { columnTable: { first: statusRow("planned") } },
        returningRows: [updated],
      }),
    );
    await updateTask(
      "t1",
      "T",
      "planned",
      undefined,
      undefined,
      "b1",
      "old",
      "low",
      1,
      "u9",
      "u1",
    );
    expect(publishEvent).not.toHaveBeenCalledWith(
      "task.status_changed",
      expect.anything(),
    );
    expect(publishEvent).toHaveBeenCalledWith(
      "task.updated",
      expect.anything(),
    );
  });
});
