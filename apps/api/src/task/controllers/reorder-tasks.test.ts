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
import reorderTasks, { taskStatusColumnIds } from "./reorder-tasks";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("reorderTasks parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("maps both id and slug to the owning column", () => {
    const map = taskStatusColumnIds([{ id: "c1", slug: "planned" }]);
    expect(map.get("c1")).toBe("c1");
    expect(map.get("planned")).toBe("c1");
  });

  it("400s on duplicate task ids without touching the database", async () => {
    const error = await failureOf(() =>
      reorderTasks(
        "b1",
        [
          { id: "t1", position: 0, status: "planned" },
          { id: "t1", position: 1, status: "planned" },
        ],
        "u1",
      ),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Duplicate task IDs");
  });

  it("400s when a task is not on the target board", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ id: "t1" }], []],
      }),
    );
    const error = await failureOf(() =>
      reorderTasks(
        "b1",
        [
          { id: "t1", position: 0, status: "planned" },
          { id: "t2", position: 1, status: "planned" },
        ],
        "u1",
      ),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Every task must belong to the target board");
  });

  it("400s on a status that is not a board column", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ id: "t1" }], [{ id: "c1", slug: "planned" }]],
      }),
    );
    const error = await failureOf(() =>
      reorderTasks("b1", [{ id: "t1", position: 0, status: "nope" }], "u1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Invalid task status");
  });

  it("reorders and publishes the relation refresh", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "t1" }, { id: "t2" }],
          [
            { id: "c1", slug: "planned" },
            { id: "c2", slug: "done" },
          ],
        ],
      }),
    );
    await expect(
      reorderTasks(
        "b1",
        [
          { id: "t1", position: 1, status: "planned" },
          { id: "t2", position: 0, status: "done" },
        ],
        "u1",
      ),
    ).resolves.toEqual({ success: true, updatedCount: 2 });
    expect(publishEvent).toHaveBeenCalledWith("task-relation.refresh", {
      boardId: "b1",
      userId: "u1",
    });
  });
});
