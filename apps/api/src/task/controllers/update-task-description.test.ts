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

vi.mock("../../storage/cleanup-assets", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    deleteOrphanedAssets: vi.fn(async () => undefined),
  };
});

vi.mock("../../notification/controllers/create-notification", () => ({
  default: vi.fn(async () => undefined),
}));

import { publishEvent } from "../../events";
import createNotification from "../../notification/controllers/create-notification";
import updateTaskDescription from "./update-task-description";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("updateTaskDescription parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s an unknown task", async () => {
    state.set(fakeDb({ query: { taskTable: { first: undefined } } }));
    const error = await failureOf(() =>
      updateTaskDescription({
        id: "missing",
        description: "d",
        currentUserId: "u1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("500s when the update affects no rows", async () => {
    state.set(
      fakeDb({
        query: {
          taskTable: {
            first: { id: "t1", description: "old", descriptionHistory: [] },
          },
        },
        returningRows: [],
      }),
    );
    const error = await failureOf(() =>
      updateTaskDescription({
        id: "t1",
        description: "new",
        currentUserId: "u1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to update task description");
  });

  it("publishes the change and notifies only newly mentioned members", async () => {
    const updated = { id: "t1", boardId: "b1", title: "T" };
    state.set(
      fakeDb({
        query: {
          taskTable: {
            first: {
              id: "t1",
              description: 'already <kaneo-mention id="old"></kaneo-mention>',
              descriptionHistory: [],
            },
          },
        },
        returningRows: [updated],
        select: [{ name: "Ada" }],
      }),
    );
    const result = await updateTaskDescription({
      id: "t1",
      description:
        'now <kaneo-mention id="old"></kaneo-mention> and <kaneo-mention id="new1"></kaneo-mention> plus <kaneo-mention id="u1"></kaneo-mention>',
      currentUserId: "u1",
    });
    expect(result).toBe(updated);
    expect(publishEvent).toHaveBeenCalledWith(
      "task.description_changed",
      expect.objectContaining({
        taskId: "t1",
        oldDescription: 'already <kaneo-mention id="old"></kaneo-mention>',
      }),
    );
    // old: already mentioned → skip; u1: the editor → skip; new1: notified.
    expect(createNotification).toHaveBeenCalledTimes(1);
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "new1" }),
    );
  });

  it("notifies nobody when no new mentions appear", async () => {
    state.set(
      fakeDb({
        query: {
          taskTable: {
            first: { id: "t1", description: "plain", descriptionHistory: [] },
          },
        },
        returningRows: [{ id: "t1", boardId: "b1", title: "T" }],
      }),
    );
    await updateTaskDescription({
      id: "t1",
      description: "still plain",
      currentUserId: "u1",
    });
    expect(createNotification).not.toHaveBeenCalled();
  });
});
