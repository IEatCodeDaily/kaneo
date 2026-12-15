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

describe("getRepoPullRequestCommits parity", () => {
  it("maps the paginated commit list", async () => {
    const paginate = vi.fn().mockResolvedValue([
      {
        sha: "s1",
        commit: {
          message: "do it",
          author: { name: "Raisal" },
          committer: { date: "2026-01-02" },
        },
        author: { login: "r", avatar_url: "a" },
        html_url: "u1",
      },
      {
        sha: "s2",
        commit: { message: "fix", author: null, committer: null },
        author: null,
        html_url: "u2",
      },
    ]);
    mocks.getGitHubRepoClient.mockReturnValue(
      client({ rest: { pulls: { listCommits: vi.fn() } }, paginate }),
    );

    const { getRepoPullRequestCommits } = await import(
      "./get-repo-pull-request-commits"
    );
    const result = await getRepoPullRequestCommits({ repoId: "r1", number: 9 });
    expect(result).toEqual({
      commits: [
        {
          sha: "s1",
          message: "do it",
          authorLogin: "r",
          authorAvatarUrl: "a",
          committedAt: "2026-01-02",
          url: "u1",
        },
        {
          sha: "s2",
          message: "fix",
          authorLogin: null,
          authorAvatarUrl: null,
          committedAt: null,
          url: "u2",
        },
      ],
    });
    expect(paginate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ pull_number: 9, per_page: 100 }),
    );
  });
});
