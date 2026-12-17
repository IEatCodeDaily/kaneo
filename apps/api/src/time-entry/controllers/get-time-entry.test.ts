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

import getTimeEntry from "./get-time-entry";

describe("getTimeEntry parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns the entry when it exists", async () => {
    const row = { id: "te1", taskId: "t1", userId: "u1" };
    state.set(fakeDb({ selectQueue: [[row]] }));
    expect(await getTimeEntry("te1")).toEqual(row);
  });

  it("returns undefined when the entry is missing", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(await getTimeEntry("te-missing")).toBeUndefined();
  });
});
