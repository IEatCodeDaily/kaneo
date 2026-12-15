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

import getMilestone from "./get-milestone";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("getMilestone parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the milestone does not exist on the board", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() => getMilestone("b1", "missing"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Milestone not found");
  });

  it("returns the milestone", async () => {
    const milestone = { id: "m1", boardId: "b1", name: "Alpha" };
    state.set(fakeDb({ selectQueue: [[milestone]] }));
    expect(await getMilestone("b1", "m1")).toEqual(milestone);
  });
});
