import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const mocks = vi.hoisted(() => ({
  getRepoItemTaskLinks: vi.fn(),
}));

vi.mock("./repo-task-links", () => ({
  getRepoItemTaskLinks: mocks.getRepoItemTaskLinks,
  getRepoItemTaskLinksEffect: (...args: unknown[]) =>
    Effect.promise(() => mocks.getRepoItemTaskLinks(...args)),
}));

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

import { getRepoPullRequest } from "./get-repo-pull-request";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const pullRequest = { id: "p1", repoId: "r1", number: 9 };

describe("getRepoPullRequest parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the mirrored pull request is missing", async () => {
    state.set(
      fakeDb({ query: { repoPullRequestTable: { first: undefined } } }),
    );
    const error = await failureOf(() => getRepoPullRequest("r1", 9, "o1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Pull request not found");
  });

  it("attaches task links when an organization context is present", async () => {
    const links = [{ id: "l1", taskId: "t1" }];
    mocks.getRepoItemTaskLinks.mockResolvedValue(links);
    state.set(
      fakeDb({ query: { repoPullRequestTable: { first: pullRequest } } }),
    );
    const result = await getRepoPullRequest("r1", 9, "o1");
    expect(result).toEqual({ ...pullRequest, taskLinks: links });
    expect(mocks.getRepoItemTaskLinks).toHaveBeenCalledWith(
      "r1",
      9,
      "pullRequest",
      "o1",
    );
  });

  it("returns empty task links without an organization context", async () => {
    state.set(
      fakeDb({ query: { repoPullRequestTable: { first: pullRequest } } }),
    );
    const result = await getRepoPullRequest("r1", 9);
    expect(result).toEqual({ ...pullRequest, taskLinks: [] });
    expect(mocks.getRepoItemTaskLinks).not.toHaveBeenCalled();
  });
});
