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

import getFlagTypesByBoardId from "./get-flag-types-by-board-id";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("getFlagTypesByBoardId parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns existing flag types without seeding", async () => {
    const rows = [{ id: "ft1", name: "Blocked", position: 0 }];
    state.set(fakeDb({ selectQueue: [rows] }));
    expect(await getFlagTypesByBoardId("b1")).toEqual(rows);
  });

  it("404s when an empty board does not exist", async () => {
    state.set(fakeDb({ selectQueue: [[], []] }));
    const error = await failureOf(() => getFlagTypesByBoardId("b-missing"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Board not found");
  });

  it("seeds the four defaults on first read", async () => {
    const seeded = [
      { id: "ft1", name: "Blocked", position: 0 },
      { id: "ft2", name: "Need Approval", position: 1 },
    ];
    state.set(
      fakeDb({
        selectQueue: [[], [{ id: "b1" }]],
        returningRows: seeded,
      }),
    );
    expect(await getFlagTypesByBoardId("b1")).toEqual(seeded);
  });

  it("re-reads when seeding resolves empty (conflict path)", async () => {
    const rows = [{ id: "ft1", name: "Blocked", position: 0 }];
    state.set(
      fakeDb({
        selectQueue: [[], [{ id: "b1" }], rows],
        returningRows: [],
      }),
    );
    expect(await getFlagTypesByBoardId("b1")).toEqual(rows);
  });
});
