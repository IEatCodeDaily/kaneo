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

import updateFlagType from "./update-flag-type";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("updateFlagType parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the flag type does not exist", async () => {
    state.set(fakeDb({ returningRows: [] }));
    const error = await failureOf(() =>
      updateFlagType("ft-missing", { name: "Renamed" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Flag type not found");
  });

  it("updates and returns the row", async () => {
    const row = { id: "ft1", name: "Renamed", position: 2 };
    state.set(fakeDb({ returningRows: [row] }));
    expect(
      await updateFlagType("ft1", { name: "Renamed", position: 2 }),
    ).toEqual(row);
  });
});
