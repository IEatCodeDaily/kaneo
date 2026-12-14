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

import getTaskRelations from "./get-task-relations";

describe("getTaskRelations parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("returns an empty list when the task has no relations", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(await getTaskRelations("t1", "o1")).toEqual([]);
  });

  it("attaches both endpoint tasks when they are visible in the org", async () => {
    const source = {
      id: "t1",
      title: "A",
      status: "to-do",
      priority: null,
      number: 1,
      boardId: "b1",
      userId: null,
      assigneeName: null,
    };
    const target = { ...source, id: "t2", title: "B", number: 2 };
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              id: "rel-1",
              sourceTaskId: "t1",
              targetTaskId: "t2",
              relationType: "blocks",
              createdAt: "x",
            },
          ],
          [source, target],
        ],
      }),
    );
    expect(await getTaskRelations("t1", "o1")).toEqual([
      {
        id: "rel-1",
        sourceTaskId: "t1",
        targetTaskId: "t2",
        relationType: "blocks",
        createdAt: "x",
        sourceTask: source,
        targetTask: target,
      },
    ]);
  });

  it("drops relations whose endpoint sits outside the organization", async () => {
    const source = {
      id: "t1",
      title: "A",
      status: "to-do",
      priority: null,
      number: 1,
      boardId: "b1",
      userId: null,
      assigneeName: null,
    };
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              id: "rel-1",
              sourceTaskId: "t1",
              targetTaskId: "foreign",
              relationType: "blocks",
              createdAt: "x",
            },
          ],
          [source],
        ],
      }),
    );
    expect(await getTaskRelations("t1", "o1")).toEqual([]);
  });
});
