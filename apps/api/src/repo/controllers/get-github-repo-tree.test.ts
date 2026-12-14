import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getGitHubRepoClient: vi.fn(),
}));

vi.mock("./manage-github-repo", () => ({
  // Boundary face (pre-migration consumers) and Effect twin (cores) share
  // one mock so the pins hold on either side of the migration.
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

describe("getGitHubRepoTree parity", () => {
  it("reads the tree at the resolved ref and maps entries", async () => {
    const octokit = {
      rest: {
        repos: {
          getCommit: vi.fn().mockResolvedValue({
            data: { sha: "c1", commit: { tree: { sha: "t1" } } },
          }),
        },
        git: {
          getTree: vi.fn().mockResolvedValue({
            data: {
              truncated: true,
              tree: [
                {
                  path: "a/b.ts",
                  sha: "s1",
                  type: "blob",
                  size: 10,
                  mode: "100644",
                },
                { path: "c", sha: "s2", type: "tree", mode: "04000" },
                { path: "l", sha: "s3", type: "blob", size: 3, mode: "120000" },
                { path: "s", sha: "s4", type: "commit", mode: "160000" },
              ],
            },
          }),
        },
      },
    };
    mocks.getGitHubRepoClient.mockReturnValue(client(octokit));

    const { getGitHubRepoTree } = await import("./get-github-repo-tree");
    const result = await getGitHubRepoTree({ repoId: "r1", ref: "dev" });
    expect(result).toEqual({
      entries: [
        { name: "b.ts", path: "a/b.ts", type: "file", size: 10, sha: "s1" },
        { name: "c", path: "c", type: "dir", size: 0, sha: "s2" },
        { name: "l", path: "l", type: "symlink", size: 3, sha: "s3" },
        { name: "s", path: "s", type: "submodule", size: 0, sha: "s4" },
      ],
      ref: "c1",
      truncated: true,
    });
    expect(octokit.rest.repos.getCommit).toHaveBeenCalledWith(
      expect.objectContaining({ ref: "dev" }),
    );
    expect(octokit.rest.git.getTree).toHaveBeenCalledWith(
      expect.objectContaining({ tree_sha: "t1", recursive: "1" }),
    );
  });

  it("falls back to the default branch when no ref is given", async () => {
    const octokit = {
      rest: {
        repos: {
          getCommit: vi.fn().mockResolvedValue({
            data: { sha: "c2", commit: { tree: { sha: "t2" } } },
          }),
        },
        git: { getTree: vi.fn().mockResolvedValue({ data: { tree: [] } }) },
      },
    };
    mocks.getGitHubRepoClient.mockReturnValue(client(octokit));

    const { getGitHubRepoTree } = await import("./get-github-repo-tree");
    const result = await getGitHubRepoTree({ repoId: "r1" });
    expect(result.entries).toEqual([]);
    expect(result.ref).toBe("c2");
    expect(octokit.rest.repos.getCommit).toHaveBeenCalledWith(
      expect.objectContaining({ ref: "main" }),
    );
  });
});
