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

vi.mock("../../resource-access", () => ({
  listAccessibleResourceIds: vi.fn(async () => ["board-2"]),
}));

import getBoardTaskRelations from "./get-board-task-relations";

describe("getBoardTaskRelations parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns empty buckets when the board has no tasks", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(await getBoardTaskRelations("b1", "o1", "u1")).toEqual({
      relations: [],
      foreignTasks: [],
    });
  });

  it("keeps edges between two local tasks and skips foreign lookups", async () => {
    const edge = {
      id: "e1",
      sourceTaskId: "l1",
      targetTaskId: "l2",
      relationType: "blocks",
    };
    state.set(
      fakeDb({ selectQueue: [[{ id: "l1" }, { id: "l2" }], [edge]] }),
    );
    expect(await getBoardTaskRelations("b1", "o1", "u1")).toEqual({
      relations: [edge],
      foreignTasks: [],
    });
  });

  it("resolves a visible foreign parent and keeps its edge", async () => {
    const edge = {
      id: "e1",
      sourceTaskId: "f1",
      targetTaskId: "l1",
      relationType: "subtask",
    };
    const foreignRow = {
      id: "f1",
      title: "Outside",
      number: 9,
      status: "to-do",
      priority: null,
      startDate: null,
      dueDate: null,
      boardId: "board-2",
      boardName: "Other",
      boardSlug: "other",
    };
    state.set(
      fakeDb({
        selectQueue: [[{ id: "l1" }], [edge], [foreignRow]],
      }),
    );
    expect(await getBoardTaskRelations("b1", "o1", "u1")).toEqual({
      relations: [edge],
      foreignTasks: [foreignRow],
    });
  });

  it("drops edges to foreign tasks the viewer cannot see", async () => {
    const edge = {
      id: "e1",
      sourceTaskId: "f1",
      targetTaskId: "l1",
      relationType: "subtask",
    };
    const foreignRow = {
      id: "f1",
      title: "Hidden",
      number: 9,
      status: "to-do",
      priority: null,
      startDate: null,
      dueDate: null,
      boardId: "board-hidden",
      boardName: "Hidden",
      boardSlug: "hidden",
    };
    state.set(
      fakeDb({ selectQueue: [[{ id: "l1" }], [edge], [foreignRow]] }),
    );
    expect(await getBoardTaskRelations("b1", "o1", "u1")).toEqual({
      relations: [],
      foreignTasks: [],
    });
  });
});
