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

import getTimeEntriesByTaskId from "./get-time-entries";

describe("getTimeEntriesByTaskId parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns the joined rows", async () => {
    const rows = [
      { id: "te1", userName: "Author", duration: 60 },
      { id: "te2", userName: null, duration: 30 },
    ];
    state.set(fakeDb({ selectQueue: [rows] }));
    expect(await getTimeEntriesByTaskId("t1")).toEqual(rows);
  });

  it("returns an empty list when the task has no entries", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(await getTimeEntriesByTaskId("t-empty")).toEqual([]);
  });
});
