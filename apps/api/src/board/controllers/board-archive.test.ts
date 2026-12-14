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

import archiveBoard from "./archive-board";
import unarchiveBoard from "./unarchive-board";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: { status?: number; constructor?: { status?: number }; message?: string }) => error,
  );

describe("board archive parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("archive 404s when the board is missing or in another org", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() => archiveBoard("missing", "o1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe(
      "Board doesn't exist or doesn't belong to the specified organization",
    );
  });

  it("archive stamps archivedAt and returns the row", async () => {
    const archived = { id: "b1", archivedAt: new Date("2026-01-01T00:00:00Z") };
    state.set(
      fakeDb({ selectQueue: [[{ id: "b1" }]], returningRows: [archived] }),
    );
    expect(await archiveBoard("b1", "o1")).toEqual(archived);
  });

  it("archive 500s when the update affects no rows", async () => {
    state.set(
      fakeDb({ selectQueue: [[{ id: "b1" }]], returningRows: [] }),
    );
    const error = await failureOf(() => archiveBoard("b1", "o1"));
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to archive board");
  });

  it("unarchive clears archivedAt and returns the row", async () => {
    const unarchived = { id: "b1", archivedAt: null };
    state.set(
      fakeDb({ selectQueue: [[{ id: "b1" }]], returningRows: [unarchived] }),
    );
    expect(await unarchiveBoard("b1", "o1")).toEqual(unarchived);
  });

  it("unarchive 404s / 500s on the same guards", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const missing = await failureOf(() => unarchiveBoard("missing", "o1"));
    expect(missing?.status ?? missing?.constructor?.status).toBe(404);
    state.set(
      fakeDb({ selectQueue: [[{ id: "b1" }]], returningRows: [] }),
    );
    const failed = await failureOf(() => unarchiveBoard("b1", "o1"));
    expect(failed?.status ?? failed?.constructor?.status).toBe(500);
    expect(failed?.message).toBe("Failed to unarchive board");
  });
});
