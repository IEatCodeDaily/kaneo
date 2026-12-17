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

import getActivitiesFromTaskId from "./get-activities";

describe("getActivities parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns the canned activity rows", async () => {
    const rows = [
      { id: "a2", content: "line1\n\nline2" },
      { id: "a1", content: "first" },
    ];
    state.set(fakeDb({ query: { activityTable: { many: rows } } }));
    expect(await getActivitiesFromTaskId("t1")).toEqual(rows);
  });

  it("returns an empty list when the task has no activities", async () => {
    state.set(fakeDb({}));
    expect(await getActivitiesFromTaskId("t-empty")).toEqual([]);
  });
});
