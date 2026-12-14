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

import exportTasks from "./export-tasks";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("exportTasks parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("404s an unknown board", async () => {
    state.set(fakeDb({ query: { boardTable: { first: undefined } } }));
    const error = await failureOf(() => exportTasks("missing"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Board not found");
  });

  it("exports board meta and normalised task rows", async () => {
    state.set(
      fakeDb({
        query: {
          boardTable: {
            first: {
              id: "b1",
              name: "Board",
              slug: "board",
              description: "d",
            },
          },
        },
        select: [
          {
            id: "t1",
            title: "Task",
            number: 1,
            description: null,
            status: "planned",
            priority: null,
            startDate: "2026-01-02T00:00:00.000Z",
            dueDate: "2026-02-03T00:00:00.000Z",
            position: 1,
            createdAt: "2026-01-01T00:00:00.000Z",
            userId: "u1",
            assigneeName: "Ada",
            assigneeId: "u1",
          },
        ],
      }),
    );
    const result = await exportTasks("b1");
    expect(result.board.name).toBe("Board");
    expect(result.board.slug).toBe("board");
    expect(result.board.description).toBe("d");
    expect(typeof result.board.exportedAt).toBe("string");
    expect(result.tasks).toEqual([
      {
        title: "Task",
        description: "",
        status: "planned",
        priority: "low",
        dueDate: "2026-02-03T00:00:00.000Z",
        startDate: "2026-01-02T00:00:00.000Z",
        userId: "u1",
      },
    ]);
  });
});
