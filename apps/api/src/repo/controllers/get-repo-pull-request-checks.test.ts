import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getGitHubRepoClient: vi.fn(),
}));

vi.mock("./manage-github-repo", () => ({
  getGitHubRepoClient: (...args: unknown[]) =>
    Effect.runPromise(mocks.getGitHubRepoClient(...args)),
  getGitHubRepoClientEffect: mocks.getGitHubRepoClient,
}));

const client = (octokit: unknown) =>
  Effect.succeed({
    repo: { owner: "acme", name: "app", defaultBranch: "main" },
    octokit,
  });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getRepoPullRequestChecks parity", () => {
  it("rolls up check runs and workflow runs filtered to the head SHA", async () => {
    const paginate = vi
      .fn()
      .mockImplementation((_fn: unknown, params: { ref?: string }) =>
        params.ref !== undefined
          ? Promise.resolve([
              {
                name: "lint",
                status: "completed",
                conclusion: "success",
                started_at: "2026-01-01T00:00:00Z",
                completed_at: "2026-01-01T00:01:00Z",
                html_url: "u1",
              },
            ])
          : Promise.resolve([
              {
                name: "build",
                display_title: "build #12",
                status: "in_progress",
                conclusion: null,
                run_number: 12,
                run_started_at: "2026-01-01T00:00:00Z",
                created_at: "2026-01-01T00:00:00Z",
                updated_at: "2026-01-01T00:02:00Z",
                html_url: "u2",
              },
            ]),
      );
    const pullsGet = vi
      .fn()
      .mockResolvedValue({ data: { head: { sha: "abc" }, html_url: "pr" } });
    mocks.getGitHubRepoClient.mockReturnValue(
      client({
        rest: {
          pulls: { get: pullsGet },
          checks: { listForRef: vi.fn() },
          actions: { listWorkflowRunsForRepo: vi.fn() },
        },
        paginate,
      }),
    );

    const { getRepoPullRequestChecks } = await import(
      "./get-repo-pull-request-checks"
    );
    const result = await getRepoPullRequestChecks({ repoId: "r1", number: 5 });
    expect(result.headSha).toBe("abc");
    expect(result.checks).toEqual([
      {
        name: "lint",
        status: "completed",
        conclusion: "success",
        startedAt: "2026-01-01T00:00:00Z",
        completedAt: "2026-01-01T00:01:00Z",
        url: "u1",
      },
    ]);
    expect(result.runs).toEqual([
      {
        name: "build",
        status: "in_progress",
        conclusion: null,
        startedAt: "2026-01-01T00:00:00Z",
        completedAt: null,
        url: "u2",
      },
    ]);
    expect(result.unavailable).toEqual([]);
    expect(result.conclusion).toBe("pending");
  });

  it("reports forbidden sources as unavailable without discarding the other", async () => {
    const paginate = vi.fn().mockImplementation(
      (
        _fn: unknown,
        params: {
          ref?: string;
        },
      ) =>
        params.ref !== undefined
          ? Promise.reject(Object.assign(new Error("no"), { status: 403 }))
          : Promise.resolve([
              {
                name: "build",
                display_title: null,
                status: "completed",
                conclusion: "success",
                run_number: 3,
                run_started_at: null,
                created_at: "2026-01-01T00:00:00Z",
                updated_at: "2026-01-01T00:05:00Z",
                html_url: "u2",
              },
            ]),
    );
    mocks.getGitHubRepoClient.mockReturnValue(
      client({
        rest: {
          pulls: {
            get: vi.fn().mockResolvedValue({
              data: { head: { sha: "abc" }, html_url: "pr" },
            }),
          },
          checks: { listForRef: vi.fn() },
          actions: { listWorkflowRunsForRepo: vi.fn() },
        },
        paginate,
      }),
    );

    const { getRepoPullRequestChecks } = await import(
      "./get-repo-pull-request-checks"
    );
    const result = await getRepoPullRequestChecks({ repoId: "r1", number: 5 });
    expect(result.unavailable).toEqual(["checks"]);
    expect(result.checks).toEqual([]);
    expect(result.runs).toHaveLength(1);
    expect(result.conclusion).toBe("success");
  });
});
