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

import getTaskFlags from "./get-task-flags";

describe("getTaskFlags parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns the joined flag rows", async () => {
    const rows = [
      {
        id: "flag1",
        taskId: "t1",
        flagTypeName: "Blocked",
        flaggedByName: "Author",
      },
    ];
    state.set(fakeDb({ selectQueue: [rows] }));
    expect(await getTaskFlags("t1")).toEqual(rows);
  });

  it("accepts a task id array", async () => {
    const rows = [{ id: "flag1", taskId: "t1" }];
    state.set(fakeDb({ selectQueue: [rows] }));
    expect(await getTaskFlags(["t1", "t2"])).toEqual(rows);
  });

  it("returns an empty list when there are no flags", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(await getTaskFlags("t-empty")).toEqual([]);
  });
});
