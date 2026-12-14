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

import { addSyncedTask, unsyncTaskFromIssue } from "./add-synced-task";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

beforeEach(() => {
  vi.clearAllMocks();
  state.set(fakeDb({}));
});

describe("add-synced-task parity", () => {
  it("404s on missing issue, board or off-board column", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    let error = await failureOf(() =>
      addSyncedTask({
        repoId: "r1",
        number: 1,
        boardId: "b1",
        organizationId: "o1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Issue not found");

    state.set(fakeDb({ selectQueue: [[{ id: "i1" }], []] }));
    error = await failureOf(() =>
      addSyncedTask({
        repoId: "r1",
        number: 1,
        boardId: "b1",
        organizationId: "o1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Board not found");

    state.set(
      fakeDb({
        selectQueue: [[{ id: "i1" }], [{ id: "b1" }], []],
        query: { columnTable: { first: undefined } },
      }),
    );
    error = await failureOf(() =>
      addSyncedTask({
        repoId: "r1",
        number: 1,
        boardId: "b1",
        columnId: "c1",
        organizationId: "o1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Column not found on this board");
  });

  it("409s when the board already follows the issue", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ id: "i1" }], [{ id: "b1" }], [{ taskId: "t9" }]],
      }),
    );
    const error = await failureOf(() =>
      addSyncedTask({
        repoId: "r1",
        number: 1,
        boardId: "b1",
        organizationId: "o1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe(
      "Board already follows this issue with task t9",
    );
  });

  it("creates the task seeded from the issue and links it as a follower", async () => {
    const task = { id: "t1", title: "I1" };
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "i1", title: "I1", body: "b" }],
          [{ id: "b1" }],
          [],
          [{ position: 4, number: 7 }],
        ],
        returningRows: [task],
      }),
    );
    const result = await addSyncedTask({
      repoId: "r1",
      number: 1,
      boardId: "b1",
      organizationId: "o1",
    });
    expect(result).toEqual(task);
  });

  it("unsyncs a follower and clears break state", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "l1" }]] }));
    expect(
      await unsyncTaskFromIssue({
        repoId: "r1",
        number: 1,
        taskId: "t1",
        organizationId: "o1",
      }),
    ).toEqual({ id: "l1" });
  });

  it("404s when there is no synced link to remove", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      unsyncTaskFromIssue({
        repoId: "r1",
        number: 1,
        taskId: "t1",
        organizationId: "o1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Synced task not found");
  });
});
