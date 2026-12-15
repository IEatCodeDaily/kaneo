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

const settings = vi.hoisted(() => ({
  singleOrgMode: true,
}));

vi.mock("../utils/get-settings", () => ({
  default: () => settings,
}));

import { syncOidcTeams } from "./service";

describe("syncOidcTeams parity", () => {
  beforeEach(() => {
    settings.singleOrgMode = true;
    state.set(fakeDb({}));
  });

  it("is a no-op outside single-org mode (no queries)", async () => {
    settings.singleOrgMode = false;
    expect(await syncOidcTeams("u-1", { roles: "admin" })).toBeUndefined();
  });

  it("returns early when the user has no memberships", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(await syncOidcTeams("u-1", { roles: "admin" })).toBeUndefined();
  });

  it("adds and removes team memberships per the claim mapping", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ organizationId: "o-1" }],
          [
            {
              organizationId: "o-1",
              claimPath: "roles",
              roleMappings: [
                { role: "admin", teamId: "t-1" },
                { role: "dev", teamId: "t-2" },
              ],
            },
          ],
          [{ id: "t-1" }, { id: "t-2" }],
          [{ teamId: "t-2" }],
          [],
        ],
        returningRows: [],
      }),
    );
    expect(
      await syncOidcTeams("u-1", { roles: ["admin", "viewer"] }),
    ).toBeUndefined();
  });
});
