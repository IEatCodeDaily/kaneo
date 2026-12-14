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

import { publishEvent } from "../../events";
import { publishProjectTicketUpdates } from "../../project/publish-project-ticket-updates";
import setTaskArchived from "./set-task-archived";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("setTaskArchived parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s an unknown task", async () => {
    state.set(fakeDb({ query: { taskTable: { first: undefined } } }));
    const error = await failureOf(() =>
      setTaskArchived({ id: "missing", archived: true, currentUserId: "u1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("is idempotent: returns the task unchanged without an update", async () => {
    const existing = { id: "t1", boardId: "b1", archivedAt: new Date(1) };
    state.set(fakeDb({ query: { taskTable: { first: existing } } }));
    await expect(
      setTaskArchived({ id: "t1", archived: true, currentUserId: "u1" }),
    ).resolves.toBe(existing);
    expect(publishEvent).not.toHaveBeenCalled();
    expect(publishProjectTicketUpdates).not.toHaveBeenCalled();
  });

  it("archives without touching status and publishes the refresh", async () => {
    const updated = { id: "t1", boardId: "b1", archivedAt: new Date(2) };
    state.set(
      fakeDb({
        query: {
          taskTable: { first: { id: "t1", boardId: "b1", archivedAt: null } },
        },
        returningRows: [updated],
      }),
    );
    await expect(
      setTaskArchived({ id: "t1", archived: true, currentUserId: "u1" }),
    ).resolves.toBe(updated);
    expect(publishEvent).toHaveBeenCalledWith("task-relation.refresh", {
      boardId: "b1",
      userId: "u1",
    });
    expect(publishProjectTicketUpdates).toHaveBeenCalledWith("t1");
  });

  it("500s when the update affects no rows", async () => {
    state.set(
      fakeDb({
        query: {
          taskTable: { first: { id: "t1", boardId: "b1", archivedAt: null } },
        },
        returningRows: [],
      }),
    );
    const error = await failureOf(() =>
      setTaskArchived({ id: "t1", archived: true, currentUserId: "u1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to archive task");
  });
});
