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

import claimTaskNumbers, { claimTaskNumber } from "./claim-task-numbers";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("claimTaskNumbers parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("reserves count consecutive numbers ending at the counter", async () => {
    state.set(fakeDb({ returningRows: [{ lastTaskNumber: 12 }] }));
    await expect(claimTaskNumbers("b1", 3)).resolves.toBe(10);
    await expect(claimTaskNumber("b1")).resolves.toBe(12);
  });

  it("404s when the board row is missing", async () => {
    state.set(fakeDb({ returningRows: [] }));
    const error = await failureOf(() => claimTaskNumbers("missing", 1));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Board not found");
  });
});
