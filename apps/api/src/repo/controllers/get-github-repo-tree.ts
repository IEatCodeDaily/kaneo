import { Effect } from "effect";
import { RepoOperationError } from "../errors";
import { getGitHubRepoClientEffect } from "./manage-github-repo";

export type GitHubRepoTreeEntry = {
  name: string;
  path: string;
  type: "file" | "dir" | "symlink" | "submodule";
  size: number;
  sha: string;
};

export type GitHubRepoTree = {
  entries: GitHubRepoTreeEntry[];
  ref: string;
  truncated: boolean;
};

function entryType(entry: { type?: string; mode?: string }) {
  if (entry.type === "tree") return "dir" as const;
  if (entry.type === "commit") return "submodule" as const;
  if (entry.mode === "120000") return "symlink" as const;
  return "file" as const;
}

/**
 * Read the repository tree in one GitHub request after resolving its ref.
 * GitHub truncates exceptionally large recursive trees; callers must use the
 * existing contents endpoint as a bounded lazy fallback in that case.
 */
export const getGitHubRepoTreeEffect = Effect.fn("repo.getGitHubRepoTree")(
  function* ({ repoId, ref }: { repoId: string; ref?: string }) {
    const { repo, octokit } = yield* getGitHubRepoClientEffect(repoId);
    const resolvedRef = ref ?? repo.defaultBranch ?? "HEAD";
    const { data: commit } = yield* Effect.tryPromise({
      try: () =>
        octokit.rest.repos.getCommit({
          owner: repo.owner,
          repo: repo.name,
          ref: resolvedRef,
        }),
      catch: (cause) => new RepoOperationError({ cause }),
    });
    const { data: tree } = yield* Effect.tryPromise({
      try: () =>
        octokit.rest.git.getTree({
          owner: repo.owner,
          repo: repo.name,
          tree_sha: commit.commit.tree.sha,
          recursive: "1",
        }),
      catch: (cause) => new RepoOperationError({ cause }),
    });

    return {
      entries: (tree.tree ?? [])
        .filter((entry) => entry.path && entry.sha)
        .map((entry) => {
          const path = entry.path as string;
          return {
            name: path.split("/").pop() as string,
            path,
            type: entryType(entry),
            size: entry.size ?? 0,
            sha: entry.sha as string,
          };
        }),
      ref: commit.sha,
      truncated: tree.truncated,
    };
  },
);

/** Promise boundary (same signature as before the migration). */
const getGitHubRepoTree = (args: { repoId: string; ref?: string }) =>
  Effect.runPromise(getGitHubRepoTreeEffect(args));

export { getGitHubRepoTree };
export default getGitHubRepoTree;
