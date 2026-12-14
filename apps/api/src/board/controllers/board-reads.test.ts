import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const state = vi.hoisted(() => {
  const holder = {
    current: {} as unknown,
    accessible: [] as string[],
  };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
    setAccessible: (ids: string[]) => {
      holder.accessible = ids;
    },
    getAccessible: () => holder.accessible,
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

vi.mock("../../resource-access", () => ({
  listAccessibleResourceIds: vi.fn(async () => state.getAccessible()),
}));

import deleteBoard from "./delete-board";
import getBoard from "./get-board";
import getBoards from "./get-boards";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("board reads/delete parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
    state.setAccessible(["b1"]);
  });

  it("getBoard 404s when the board is missing", async () => {
    state.set(fakeDb({ query: { boardTable: { first: undefined } } }));
    const error = await failureOf(() => getBoard("missing", "o1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Board not found");
  });

  it("getBoard returns the board with its tasks", async () => {
    const board = { id: "b1", tasks: [{ id: "t1" }] };
    state.set(fakeDb({ query: { boardTable: { first: board } } }));
    expect(await getBoard("b1", "o1")).toEqual(board);
  });

  it("deleteBoard returns the fetched board and 500s when the delete misses", async () => {
    const existing = { id: "b1", tasks: [] };
    state.set(
      fakeDb({
        query: { boardTable: { first: existing } },
        returningRows: [{ id: "b1" }],
      }),
    );
    expect(await deleteBoard("b1", "o1")).toEqual(existing);
    state.set(
      fakeDb({ query: { boardTable: { first: existing } }, returningRows: [] }),
    );
    const error = await failureOf(() => deleteBoard("b1", "o1"));
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to delete board");
  });

  it("deleteBoard 404s through getBoard when the board is missing", async () => {
    state.set(fakeDb({ query: { boardTable: { first: undefined } } }));
    const error = await failureOf(() => deleteBoard("missing", "o1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Board not found");
  });

  it("getBoards filters inaccessible boards and computes statistics", async () => {
    const boards = [
      {
        id: "b1",
        createdAt: new Date("2026-01-01T00:00:00Z"),
        archivedAt: null,
        tasks: [
          {
            status: "done",
            archivedAt: null,
            dueDate: new Date("2026-02-10T00:00:00Z"),
            startDate: new Date("2026-02-01T00:00:00Z"),
          },
          {
            status: "to-do",
            archivedAt: null,
            dueDate: new Date("2026-01-05T00:00:00Z"),
            startDate: null,
          },
        ],
        columns: [
          { slug: "done", isFinal: true },
          { slug: "to-do", isFinal: false },
        ],
      },
      {
        id: "b-hidden",
        createdAt: new Date(),
        archivedAt: null,
        tasks: [],
        columns: [],
      },
    ];
    state.set(fakeDb({ query: { boardTable: { many: boards } } }));
    const result = await getBoards("o1", "u1");
    expect(result.map((board) => board.id)).toEqual(["b1"]);
    const stats = result[0]?.statistics;
    expect(stats).toMatchObject({
      completionPercentage: 50,
      totalTasks: 2,
      // Task without startDate falls back to its due date for the span start.
      dueDate: new Date("2026-01-05T00:00:00Z"),
      startsAt: new Date("2026-01-05T00:00:00Z"),
      endsAt: new Date("2026-02-10T00:00:00Z"),
    });
    expect(result[0]?.columns).toEqual([]);
    expect(result[0]?.archivedTasks).toEqual([]);
    expect(result[0]?.backlogColumns).toEqual([]);
  });

  it("getBoards reports 0% for a board without tasks", async () => {
    const boards = [
      {
        id: "b-empty",
        createdAt: new Date("2026-01-01T00:00:00Z"),
        archivedAt: null,
        tasks: [],
        columns: [],
      },
    ];
    state.setAccessible(["b-empty"]);
    state.set(fakeDb({ query: { boardTable: { many: boards } } }));
    const result = await getBoards("o1", "u1");
    expect(result[0]?.statistics).toMatchObject({
      completionPercentage: 0,
      totalTasks: 0,
      dueDate: null,
      startsAt: null,
      endsAt: null,
    });
  });
});
