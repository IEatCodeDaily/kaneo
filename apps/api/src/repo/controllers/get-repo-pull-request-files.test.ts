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

describe("getRepoPullRequestFiles parity", () => {
  it("maps files and aggregates totals; binary rows keep patch null", async () => {
    const paginate = vi.fn().mockResolvedValue([
      {
        filename: "a.ts",
        status: "modified",
        additions: 10,
        deletions: 2,
        changes: 12,
        patch: "@@ -1 +1 @@",
      },
      {
        filename: "img.png",
        status: "added",
        additions: 0,
        deletions: 0,
        changes: 0,
      },
    ]);
    mocks.getGitHubRepoClient.mockReturnValue(
      client({ rest: { pulls: { listFiles: vi.fn() } }, paginate }),
    );

    const { getRepoPullRequestFiles } = await import(
      "./get-repo-pull-request-files"
    );
    const result = await getRepoPullRequestFiles({ repoId: "r1", number: 3 });
    expect(result.files).toEqual([
      {
        filename: "a.ts",
        status: "modified",
        additions: 10,
        deletions: 2,
        changes: 12,
        patch: "@@ -1 +1 @@",
      },
      {
        filename: "img.png",
        status: "added",
        additions: 0,
        deletions: 0,
        changes: 0,
        patch: null,
      },
    ]);
    expect(result.totals).toEqual({
      additions: 10,
      deletions: 2,
      changedFiles: 2,
    });
  });
});
