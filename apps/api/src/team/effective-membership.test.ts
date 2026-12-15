import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../effect/test";

const state = vi.hoisted(() => {
  const holder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
  };
});

vi.mock("../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.get();
    },
    getDatabase: state.get,
  };
});

import {
  getEffectiveTeamIdsForUser,
  getEffectiveTeamIdsForUserEffect,
  getEffectiveTeamMembers,
  getEffectiveTeamMembersEffect,
  wouldCreateTeamCycle,
  wouldCreateTeamCycleEffect,
} from "./effective-membership";

describe("effective-membership parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("getEffectiveTeamIdsForUser maps the raw rows to ids", async () => {
    state.set(fakeDb({ rows: [{ id: "t-1" }, { id: "t-2" }] }));
    expect(await getEffectiveTeamIdsForUser("u-1")).toEqual(["t-1", "t-2"]);
  });

  it("getEffectiveTeamIdsForUser returns [] when the CTE finds nothing", async () => {
    expect(await getEffectiveTeamIdsForUser("u-1")).toEqual([]);
  });

  it("getEffectiveTeamMembers maps snake_case rows to the provenance shape", async () => {
    state.set(
      fakeDb({
        rows: [
          { user_id: "u-1", via_team_id: null, via_team_name: null },
          { user_id: "u-2", via_team_id: "t-9", via_team_name: "Sub" },
        ],
      }),
    );
    expect(await getEffectiveTeamMembers("t-1")).toEqual([
      { userId: "u-1", viaTeamId: null, viaTeamName: null },
      { userId: "u-2", viaTeamId: "t-9", viaTeamName: "Sub" },
    ]);
  });

  it("wouldCreateTeamCycle short-circuits on self-parenting", async () => {
    expect(await wouldCreateTeamCycle("t-1", "t-1")).toBe(true);
  });

  it("wouldCreateTeamCycle is true when the parent id appears among descendants", async () => {
    state.set(fakeDb({ rows: [{ "?column?": 1 }] }));
    expect(await wouldCreateTeamCycle("t-1", "t-9")).toBe(true);
  });

  it("wouldCreateTeamCycle is false with no descendant match", async () => {
    expect(await wouldCreateTeamCycle("t-1", "t-9")).toBe(false);
  });
});

describe("effective-membership Effect cores parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("getEffectiveTeamIdsForUserEffect maps the raw rows to ids", async () => {
    state.set(fakeDb({ rows: [{ id: "t-1" }, { id: "t-2" }] }));
    expect(
      await Effect.runPromise(getEffectiveTeamIdsForUserEffect("u-1")),
    ).toEqual(["t-1", "t-2"]);
  });

  it("getEffectiveTeamMembersEffect maps snake_case rows", async () => {
    state.set(
      fakeDb({
        rows: [{ user_id: "u-1", via_team_id: null, via_team_name: null }],
      }),
    );
    expect(
      await Effect.runPromise(getEffectiveTeamMembersEffect("t-1")),
    ).toEqual([{ userId: "u-1", viaTeamId: null, viaTeamName: null }]);
  });

  it("wouldCreateTeamCycleEffect short-circuits on self-parenting", async () => {
    expect(
      await Effect.runPromise(wouldCreateTeamCycleEffect("t-1", "t-1")),
    ).toBe(true);
  });

  it("wouldCreateTeamCycleEffect consults the descendant CTE", async () => {
    state.set(fakeDb({ rows: [{ "?column?": 1 }] }));
    expect(
      await Effect.runPromise(wouldCreateTeamCycleEffect("t-1", "t-9")),
    ).toBe(true);
    state.set(fakeDb({ rows: [] }));
    expect(
      await Effect.runPromise(wouldCreateTeamCycleEffect("t-1", "t-9")),
    ).toBe(false);
  });
});
