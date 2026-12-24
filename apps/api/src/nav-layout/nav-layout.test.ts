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

// The cores reach through the promise boundary in team/effective-membership.
vi.mock("../team/effective-membership", () => ({
  getEffectiveTeamIdsForUser: () => Promise.resolve(["t-1", "t-2"]),
}));

import {
  getNavLayoutsEffect,
  saveTeamNavLayoutEffect,
  saveUserNavLayoutEffect,
  USER_NAV_KEYS,
} from "./nav-layout";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const items = USER_NAV_KEYS.map((key) => ({ key, hidden: key === "inbox" }));

describe("nav layout cores", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("reads the caller's layout and their teams' layouts", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ items }],
          [
            { teamId: "t-1", items: [{ key: "tickets", hidden: false }] },
            { teamId: "t-2", items: [{ key: "repos", hidden: true }] },
          ],
        ],
      }),
    );
    const result = await getNavLayoutsEffect("u-1", "org-1");
    // biome-ignore lint/suspicious/noExplicitAny: fakeDb leaves the Effect services untyped in unit tests
    expect(result).toEqual({
      me: items,
      teams: {
        "t-1": [{ key: "tickets", hidden: false }],
        "t-2": [{ key: "repos", hidden: true }],
      },
    } as any);
  });

  it("reports no layout when nothing is saved", async () => {
    state.set(fakeDb({ selectQueue: [[], []] }));
    const result = await getNavLayoutsEffect("u-1", "org-1");
    // biome-ignore lint/suspicious/noExplicitAny: see above
    expect(result).toEqual({ me: null, teams: {} } as any);
  });

  it("saves a personal layout", async () => {
    state.set(fakeDb({ returningRows: [{ items }] }));
    const result = await saveUserNavLayoutEffect("u-1", "org-1", items);
    // biome-ignore lint/suspicious/noExplicitAny: see above
    expect(result).toEqual(items as any);
  });

  it("deletes the personal layout on null (back to default)", async () => {
    const result = await saveUserNavLayoutEffect("u-1", "org-1", null);
    expect(result).toBeNull();
  });

  it("refuses a team from another organization", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      saveTeamNavLayoutEffect("t-x", "org-1", [
        { key: "tickets", hidden: false },
      ]),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Team not found");
  });

  it("saves a team layout once the team checks out", async () => {
    const teamItems = [{ key: "tickets", hidden: true }];
    state.set(
      fakeDb({
        selectQueue: [[{ id: "t-1" }]],
        returningRows: [{ items: teamItems }],
      }),
    );
    const result = await saveTeamNavLayoutEffect("t-1", "org-1", teamItems);
    // biome-ignore lint/suspicious/noExplicitAny: see above
    expect(result).toEqual(teamItems as any);
  });
});
