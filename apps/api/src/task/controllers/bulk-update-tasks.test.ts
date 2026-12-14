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
import bulkUpdateTasks from "./bulk-update-tasks";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const taskRow = (id: string) => ({
  id,
  title: `T-${id}`,
  boardId: "b1",
  userId: null,
  dueDate: null,
  organizationId: "o1",
});

const membershipRow = { id: "m1" };
const statusRow = (slug: string) => ({
  id: `c-${slug}`,
  slug,
  statusType: "unstarted",
  position: 1,
  isFinal: false,
});

const dbFor = (operation: string, value?: string | null) => {
  if (operation === "updateStatus") {
    return fakeDb({
      selectQueue: [[taskRow("t1")], [membershipRow], [statusRow("done")]],
      query: { columnTable: { first: statusRow("done") } },
    });
  }
  return fakeDb({
    selectQueue: [[taskRow("t1")], [membershipRow]],
  });
};

const call = (
  operation: Parameters<typeof bulkUpdateTasks>[0]["operation"],
  value?: string | null,
) => bulkUpdateTasks({ taskIds: ["t1"], operation, value, userId: "u1" });

describe("bulkUpdateTasks parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when no tasks match", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() => call("updatePriority", "high"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("No tasks found");
  });

  it("400s tasks spanning multiple organizations", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [taskRow("t1"), { ...taskRow("t2"), organizationId: "o2" }],
        ],
      }),
    );
    const error = await failureOf(() => call("updatePriority", "high"));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "All tasks must belong to the same organization",
    );
  });

  it("403s a user outside the organization", async () => {
    state.set(fakeDb({ selectQueue: [[taskRow("t1")], []] }));
    const error = await failureOf(() => call("updatePriority", "high"));
    expect(error?.status ?? error?.constructor?.status).toBe(403);
    expect(error?.message).toBe("You don't have access to this organization");
  });

  it("rejects an invalid priority before writing", async () => {
    state.set(dbFor("updatePriority"));
    const error = await failureOf(() => call("updatePriority", "bogus"));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toContain('Invalid priority "bogus"');
  });

  it("updates priority and emits one event per task", async () => {
    state.set(dbFor("updatePriority"));
    await expect(call("updatePriority", "high")).resolves.toEqual({
      success: true,
      updatedCount: 1,
    });
    expect(publishEvent).toHaveBeenCalledWith(
      "task.priority_changed",
      expect.objectContaining({ taskId: "t1", newPriority: "high" }),
    );
  });

  it("updates status per board and refreshes relations", async () => {
    state.set(dbFor("updateStatus"));
    await expect(call("updateStatus", "done")).resolves.toEqual({
      success: true,
      updatedCount: 1,
    });
    expect(publishEvent).toHaveBeenCalledWith(
      "task.status_changed",
      expect.objectContaining({ taskId: "t1", newStatus: "done" }),
    );
    expect(publishEvent).toHaveBeenCalledWith("task-relation.refresh", {
      boardId: "b1",
      userId: "u1",
    });
  });

  it("archives without touching status", async () => {
    state.set(dbFor("archive"));
    await expect(call("archive")).resolves.toMatchObject({ success: true });
    expect(publishEvent).toHaveBeenCalledWith("task-relation.refresh", {
      boardId: "b1",
      userId: "u1",
    });
    expect(publishEvent).not.toHaveBeenCalledWith(
      "task.status_changed",
      expect.anything(),
    );
  });
});
