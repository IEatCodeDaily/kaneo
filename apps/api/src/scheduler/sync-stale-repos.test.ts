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

vi.mock("../repo/services/sync-gitea-repo", () => ({
  syncRepo: vi.fn(async () => undefined),
}));

import { syncRepo } from "../repo/services/sync-gitea-repo";
import { syncStaleRepos } from "./sync-stale-repos";

const thirtyOneMinutesAgo = new Date(Date.now() - 31 * 60 * 1000);
const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);

describe("syncStaleRepos parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("syncs repos that are stale or never synced, skips fresh ones", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [
            { id: "r1", name: "stale", lastSyncedAt: thirtyOneMinutesAgo },
            { id: "r2", name: "fresh", lastSyncedAt: fiveMinutesAgo },
            { id: "r3", name: "never", lastSyncedAt: null },
          ],
        ],
      }),
    );
    await syncStaleRepos();
    expect(syncRepo).toHaveBeenCalledTimes(2);
    expect(syncRepo).toHaveBeenCalledWith("r1");
    expect(syncRepo).toHaveBeenCalledWith("r3");
  });

  it("keeps syncing when one repo fails", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [
            { id: "r1", name: "bad", lastSyncedAt: null },
            { id: "r2", name: "good", lastSyncedAt: null },
          ],
        ],
      }),
    );
    vi.mocked(syncRepo).mockRejectedValueOnce(new Error("rate limited"));
    await expect(syncStaleRepos()).resolves.toBeUndefined();
    expect(syncRepo).toHaveBeenCalledTimes(2);
  });
});
