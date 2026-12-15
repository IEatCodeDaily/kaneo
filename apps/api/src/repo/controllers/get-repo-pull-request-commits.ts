import { Effect } from "effect";
import { RepoOperationError } from "../errors";
import { getGitHubRepoClientEffect } from "./manage-github-repo";

export type GitHubPullRequestCommit = {
  sha: string;
  message: string;
  authorLogin: string | null;
  authorAvatarUrl: string | null;
  committedAt: string | null;
  url: string;
};

export type GitHubPullRequestCommits = {
  commits: GitHubPullRequestCommit[];
};

/**
 * Serve a pull request's commit history live from GitHub. Same rationale as the
 * files endpoint: read-only, single-page data that would only rot in the mirror.
 *
 * Paginated because GitHub returns at most 100 commits per page.
 */
export const getRepoPullRequestCommitsEffect = Effect.fn(
  "repo.getRepoPullRequestCommits",
)(function* ({ repoId, number }: { repoId: string; number: number }) {
  const { repo, octokit } = yield* getGitHubRepoClientEffect(repoId);
  const commits = yield* Effect.tryPromise({
    try: () =>
      octokit.paginate(octokit.rest.pulls.listCommits, {
        owner: repo.owner,
        repo: repo.name,
        pull_number: number,
        per_page: 100,
      }),
    catch: (cause) => new RepoOperationError({ cause }),
  });

  return {
    commits: commits.map((commit) => ({
      sha: commit.sha,
      message: commit.commit.message,
      // `author` is the linked GitHub account and is null for commits authored
      // by an email GitHub cannot map to a user; fall back to the git author
      // name so the UI always has something to attribute the commit to.
      authorLogin: commit.author?.login ?? commit.commit.author?.name ?? null,
      authorAvatarUrl: commit.author?.avatar_url ?? null,
      committedAt:
        commit.commit.committer?.date ?? commit.commit.author?.date ?? null,
      url: commit.html_url,
    })),
  };
});

/** Promise boundary (same signature as before the migration). */
const getRepoPullRequestCommits = (args: { repoId: string; number: number }) =>
  Effect.runPromise(getRepoPullRequestCommitsEffect(args));

export { getRepoPullRequestCommits };
export default getRepoPullRequestCommits;
