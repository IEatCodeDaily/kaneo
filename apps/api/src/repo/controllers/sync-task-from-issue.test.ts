import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const mocks = vi.hoisted(() => ({
  getGitHubRepoClient: vi.fn(),
}));

vi.mock("./manage-github-repo", () => ({
  getGitHubRepoClient: mocks.getGitHubRepoClient,
  getGitHubRepoClientEffect: (...args: unknown[]) =>
    Effect.promise(() => mocks.getGitHubRepoClient(...args)),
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

import {
  markSyncBroken,
  syncFollowersForIssue,
  syncTaskFromIssue,
} from "./sync-task-from-issue";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

beforeEach(() => {
  vi.clearAllMocks();
  state.set(fakeDb({}));
});

describe("sync-task-from-issue parity", () => {
  it("marks a link broken", async () => {
    state.set(fakeDb({}));
    await markSyncBroken("l1", "reason");
  });

  it("updates every follower inside one transaction", async () => {
    state.set(
      fakeDb({ selectQueue: [[{ taskId: "t1" }, { taskId: "t2" }]] }),
    );
    const result = await syncFollowersForIssue({
      repoIssueId: "i1",
      title: "T",
      body: null,
    });
    expect(result).toEqual([{ taskId: "t1" }, { taskId: "t2" }]);
  });

  it("409s when the task is not a synced follower", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      syncTaskFromIssue({
        repoId: "r1",
        number: 1,
        taskId: "t1",
        organizationId: "o1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe(
      "Task is not a synced follower of this issue",
    );
  });

  it("pulls the live issue and updates the follower", async () => {
    const issuesGet = vi.fn().mockResolvedValue({
      data: { title: "Live", body: "B" },
    });
    mocks.getGitHubRepoClient.mockResolvedValue({
      repo: { owner: "acme", name: "app" },
      octokit: { rest: { issues: { get: issuesGet } } },
    });
    state.set(
      fakeDb({
        selectQueue: [[{ id: "l1", repoIssueId: "i1" }]],
        query: { taskTable: { first: { id: "t1", title: "Live" } } },
      }),
    );
    const result = await syncTaskFromIssue({
      repoId: "r1",
      number: 1,
      taskId: "t1",
      organizationId: "o1",
    });
    expect(result).toEqual({ id: "t1", title: "Live" });
  });

  it("409s when the live item is a pull request", async () => {
    const issuesGet = vi.fn().mockResolvedValue({
      data: { title: "PR", body: "", pull_request: { url: "x" } },
    });
    mocks.getGitHubRepoClient.mockResolvedValue({
      repo: { owner: "acme", name: "app" },
      octokit: { rest: { issues: { get: issuesGet } } },
    });
    state.set(fakeDb({ selectQueue: [[{ id: "l1", repoIssueId: "i1" }]] }));
    const error = await failureOf(() =>
      syncTaskFromIssue({
        repoId: "r1",
        number: 1,
        taskId: "t1",
        organizationId: "o1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe("Pull requests cannot be synced as tasks");
  });

  it("marks the link broken when GitHub access is lost", async () => {
    const issuesGet = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error("gone"), { status: 404 }));
    mocks.getGitHubRepoClient.mockResolvedValue({
      repo: { owner: "acme", name: "app" },
      octokit: { rest: { issues: { get: issuesGet } } },
    });
    state.set(fakeDb({ selectQueue: [[{ id: "l1", repoIssueId: "i1" }]] }));
    await failureOf(() =>
      syncTaskFromIssue({
        repoId: "r1",
        number: 1,
        taskId: "t1",
        organizationId: "o1",
      }),
    );
  });
});
