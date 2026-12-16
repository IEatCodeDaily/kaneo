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

import deleteFlagType from "./delete-flag-type";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("deleteFlagType parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the flag type does not exist", async () => {
    state.set(fakeDb({ returningRows: [] }));
    const error = await failureOf(() => deleteFlagType("ft-missing"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Flag type not found");
  });

  it("deletes and returns the row", async () => {
    const row = { id: "ft1", name: "Blocked" };
    state.set(fakeDb({ returningRows: [row] }));
    expect(await deleteFlagType("ft1")).toEqual(row);
  });
});
