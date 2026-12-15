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

import updateMilestone from "./update-milestone";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("updateMilestone parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the milestone does not exist on the board", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      updateMilestone("b1", "missing", { name: "New" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Milestone not found");
  });

  it("409s when the name collides with a sibling milestone", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "m1", boardId: "b1", name: "Old", status: "open" }],
          [{ id: "m2" }],
        ],
      }),
    );
    const error = await failureOf(() =>
      updateMilestone("b1", "m1", { name: "Old-but-renamed" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe(
      "A milestone with this name already exists on this board",
    );
  });

  it("renames when no sibling holds the name", async () => {
    const updated = { id: "m1", boardId: "b1", name: "New" };
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "m1", boardId: "b1", name: "Old", status: "open" }],
          [],
        ],
        returningRows: [updated],
      }),
    );
    expect(await updateMilestone("b1", "m1", { name: "New" })).toEqual(updated);
  });

  it("404s when the update affects no rows", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "m1", boardId: "b1", name: "Old", status: "open" }],
          [],
        ],
        returningRows: [],
      }),
    );
    const error = await failureOf(() =>
      updateMilestone("b1", "m1", { name: "New" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Milestone not found");
  });

  it("passes through without a rename check when the name is unchanged", async () => {
    const updated = { id: "m1", boardId: "b1", name: "Same" };
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "m1", boardId: "b1", name: "Same", status: "open" }],
        ],
        returningRows: [updated],
      }),
    );
    expect(await updateMilestone("b1", "m1", { name: "Same" })).toEqual(
      updated,
    );
  });
});
