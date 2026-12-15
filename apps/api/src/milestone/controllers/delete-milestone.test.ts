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

import deleteMilestone from "./delete-milestone";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("deleteMilestone parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the board-scoped delete affects no rows", async () => {
    state.set(fakeDb({ returningRows: [] }));
    const error = await failureOf(() => deleteMilestone("b1", "missing"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Milestone not found");
  });

  it("deletes and returns the milestone", async () => {
    const milestone = { id: "m1", boardId: "b1" };
    state.set(fakeDb({ returningRows: [milestone] }));
    expect(await deleteMilestone("b1", "m1")).toEqual(milestone);
  });
});
