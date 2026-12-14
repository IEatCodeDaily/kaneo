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

import listRepos from "./list-repos";

const _failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const repo = { id: "r1", provider: "github", owner: "acme", name: "app" };

describe("listRepos parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("attaches zero-defaulted open issue/PR counts", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [repo, { ...repo, id: "r2" }],
          [{ repoId: "r1", count: "3" }],
          [{ repoId: "r2", count: 1 }],
        ],
      }),
    );
    const repos = await listRepos("o1");
    expect(repos).toEqual([
      { ...repo, openIssueCount: 3, openPullRequestCount: 0 },
      { ...repo, id: "r2", openIssueCount: 0, openPullRequestCount: 1 },
    ]);
  });

  it("skips count queries when there are no repos", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(await listRepos("o1")).toEqual([]);
  });
});
