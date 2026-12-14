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

import createBoard from "./create-board";
import updateBoard from "./update-board";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("board create/update parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("createBoard inserts the board and its default statuses, returning the board", async () => {
    const createdBoard = { id: "b1", name: "Platform" };
    // returningRows feeds the board insert; the column inserts resolve
    // through the thenable insert chain and are discarded.
    state.set(fakeDb({ returningRows: [createdBoard] }));
    expect(await createBoard("o1", "Platform", "🚀", "platform")).toEqual(
      createdBoard,
    );
  });

  it("updateBoard 404s when the board is missing", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      updateBoard("missing", "n", "i", "s", "d", true, "o1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe(
      "Board doesn't exist or doesn't belong to the specified organization",
    );
  });

  it("updateBoard returns the updated row", async () => {
    const updated = { id: "b1", name: "Renamed" };
    state.set(
      fakeDb({ selectQueue: [[{ id: "b1" }]], returningRows: [updated] }),
    );
    expect(
      await updateBoard("b1", "Renamed", "i", "s", "d", true, "o1", 3),
    ).toEqual(updated);
  });
});
