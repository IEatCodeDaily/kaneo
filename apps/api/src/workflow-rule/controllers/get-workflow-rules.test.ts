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

import getWorkflowRules from "./get-workflow-rules";

describe("getWorkflowRules parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns the rules for the board", async () => {
    const rules = [{ id: "wr1", boardId: "b1", columnName: "Todo" }];
    state.set(fakeDb({ select: rules }));
    expect(await getWorkflowRules("b1")).toEqual(rules);
  });

  it("returns an empty list when the board has no rules", async () => {
    state.set(fakeDb({ select: [] }));
    expect(await getWorkflowRules("b1")).toEqual([]);
  });
});
