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

import createFlagType from "./create-flag-type";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const flagTypeRow = {
  id: "ft1",
  boardId: "b1",
  name: "Blocked",
  color: "#ef4444",
  icon: "ban",
  position: 0,
};

describe("createFlagType parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the board does not exist", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      createFlagType({ boardId: "b-missing", name: "Blocked" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Board not found");
  });

  it("409s when a flag type with the same name exists on the board", async () => {
    state.set(
      fakeDb({ selectQueue: [[{ id: "b1" }], [{ id: "ft-existing" }]] }),
    );
    const error = await failureOf(() =>
      createFlagType({ boardId: "b1", name: "Blocked" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe(
      "A flag type with this name already exists on this board",
    );
  });

  it("500s when the insert resolves empty", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "b1" }], []], returningRows: [] }));
    const error = await failureOf(() =>
      createFlagType({ boardId: "b1", name: "Blocked" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to create flag type");
  });

  it("creates the flag type", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ id: "b1" }], []],
        returningRows: [flagTypeRow],
      }),
    );
    const result = await createFlagType({
      boardId: "b1",
      name: "Blocked",
      color: "#ef4444",
    });
    expect(result).toEqual(flagTypeRow);
  });
});
