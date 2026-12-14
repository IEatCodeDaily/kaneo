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

import getMilestonesByBoardId from "./get-milestones-by-board-id";

describe("getMilestonesByBoardId parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns the board's milestones", async () => {
    const milestones = [
      { id: "m1", boardId: "b1", position: 0 },
      { id: "m2", boardId: "b1", position: 1 },
    ];
    state.set(fakeDb({ select: milestones }));
    expect(await getMilestonesByBoardId("b1")).toEqual(milestones);
  });

  it("returns an empty list when the board has none", async () => {
    state.set(fakeDb({ select: [] }));
    expect(await getMilestonesByBoardId("b1")).toEqual([]);
  });
});
