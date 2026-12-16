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

import createActivity from "./create-activity";

const activityRow = {
  id: "a1",
  taskId: "t1",
  type: "custom",
  userId: "u1",
  content: null,
  eventData: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
};

describe("createActivity parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("inserts the activity and returns the row", async () => {
    state.set(fakeDb({ returningRows: [activityRow] }));
    const result = await createActivity("t1", "custom", "u1", null, {
      key: "value",
    });
    expect(result).toEqual(activityRow);
  });

  it("normalizes missing eventData to null", async () => {
    state.set(fakeDb({ returningRows: [{ ...activityRow, eventData: null }] }));
    const result = await createActivity("t1", "custom", "u1", "note");
    expect(result).toEqual(activityRow);
  });
});
