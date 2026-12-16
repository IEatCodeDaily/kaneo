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

vi.mock("../../team/effective-membership", () => ({
  getEffectiveTeamIdsForUser: vi.fn(async () => ["team1", "team2"]),
}));

import { getEffectiveTeamIdsForUser } from "../../team/effective-membership";
import getFlagsForUser from "./get-flags-for-user";

describe("getFlagsForUser parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns flags targeting the user or their effective teams", async () => {
    const rows = [{ id: "flag1", taskId: "t1", targetTeamId: "team1" }];
    state.set(fakeDb({ selectQueue: [rows] }));
    const flags = await getFlagsForUser("u1");
    expect(flags).toEqual(rows);
    expect(getEffectiveTeamIdsForUser).toHaveBeenCalledWith("u1");
  });

  it("re-scopes team ids to the organization when one is given", async () => {
    const rows = [{ id: "flag2", targetUserId: "u1" }];
    state.set(fakeDb({ selectQueue: [[{ id: "team1" }], rows] }));
    const flags = await getFlagsForUser("u1", "o1");
    expect(flags).toEqual(rows);
  });

  it("falls back to a direct-user-only condition without team ids", async () => {
    vi.mocked(getEffectiveTeamIdsForUser).mockResolvedValueOnce([]);
    const rows = [{ id: "flag3" }];
    state.set(fakeDb({ selectQueue: [rows] }));
    const flags = await getFlagsForUser("u1");
    expect(flags).toEqual(rows);
  });
});
