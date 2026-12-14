import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const mocks = vi.hoisted(() => ({
  getActingOctokit: vi.fn(),
  syncGitHubIssue: vi.fn(),
}));

vi.mock("./manage-github-repo", () => ({
  getActingOctokit: mocks.getActingOctokit,
  getActingOctokitEffect: (...args: unknown[]) =>
    Effect.promise(() => mocks.getActingOctokit(...args)),
}));

vi.mock("../services/sync-github-repo", () => ({
  syncGitHubIssue: mocks.syncGitHubIssue,
  syncGitHubIssueEffect: (...args: unknown[]) =>
    Effect.tryPromise({
      try: () => mocks.syncGitHubIssue(...args),
      // Surface the raw rejection as a typed failure, mirroring the real
      // syncGitHubIssueEffect's DatabaseError failure channel.
      catch: (cause) => cause,
    }),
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

import { createSyncedIssueForTask } from "./create-synced-issue-for-task";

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

describe("createSyncedIssueForTask parity", () => {
  it("404s on missing task or repo", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    let error = await failureOf(() =>
      createSyncedIssueForTask({
        taskId: "t1",
        repoId: "r1",
        organizationId: "o1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");

    state.set(
      fakeDb({ selectQueue: [[{ id: "t1" }], []] }),
    );
    error = await failureOf(() =>
      createSyncedIssueForTask({
        taskId: "t1",
        repoId: "r1",
        organizationId: "o1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Repo not found");
  });

  it("409s before touching GitHub when the task already follows an issue", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "t1" }],
          [{ id: "r1" }],
          [{ id: "link1" }],
        ],
      }),
    );
    const error = await failureOf(() =>
      createSyncedIssueForTask({
        taskId: "t1",
        repoId: "r1",
        organizationId: "o1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe("This task already follows a GitHub issue");
    expect(mocks.getActingOctokit).not.toHaveBeenCalled();
  });

  it("creates the GitHub issue, mirrors it and links the task", async () => {
    const created = { number: 12, html_url: "gh/12" };
    const create = vi.fn().mockResolvedValue({ data: created });
    mocks.getActingOctokit.mockResolvedValue({
      repo: { owner: "acme", name: "app" },
      octokit: { rest: { issues: { create } } },
    });
    mocks.syncGitHubIssue.mockResolvedValue(12);
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "t1", title: "T", description: "D", boardId: "b1" }],
          [{ id: "r1" }],
          [],
          [{ id: "mirror1", number: 12 }],
        ],
      }),
    );
    const result = await createSyncedIssueForTask({
      taskId: "t1",
      repoId: "r1",
      organizationId: "o1",
      userId: "u1",
    });
    expect(result).toEqual({
      taskId: "t1",
      repoId: "r1",
      issueId: "mirror1",
      number: 12,
      htmlUrl: "gh/12",
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "T" }),
    );
  });

  it("502s plainly when the mirror write fails after the remote issue exists", async () => {
    const create = vi
      .fn()
      .mockResolvedValue({ data: { number: 12, html_url: "gh/12" } });
    mocks.getActingOctokit.mockResolvedValue({
      repo: { owner: "acme", name: "app" },
      octokit: { rest: { issues: { create } } },
    });
    mocks.syncGitHubIssue.mockRejectedValue(new Error("mirror down"));
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "t1", title: "T", description: null, boardId: "b1" }],
          [{ id: "r1" }],
          [],
        ],
      }),
    );
    const error = await failureOf(() =>
      createSyncedIssueForTask({
        taskId: "t1",
        repoId: "r1",
        organizationId: "o1",
        userId: "u1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(502);
    expect(error?.message).toBe(
      "Created GitHub issue #12 (gh/12) but mirroring it failed: mirror down",
    );
  });
});
