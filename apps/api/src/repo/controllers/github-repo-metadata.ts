import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { repoTable } from "../../database/schema";
import { Database } from "../../database/service";
import { RepoOperationError } from "../errors";
import { listGitHubMilestonesEffect } from "./github-issue-management";
import { getGitHubRepoClientEffect } from "./manage-github-repo";

export type GitHubRepoMetadata = {
  labels: { name: string; color: string; description: string | null }[];
  assignableUsers: { login: string; avatarUrl: string }[];
  milestones: {
    number: number;
    title: string;
    state: string;
    dueOn: string | null;
  }[];
};

const EMPTY_METADATA: GitHubRepoMetadata = {
  labels: [],
  assignableUsers: [],
  milestones: [],
};

/**
 * Live picker data for a GitHub repo: labels, assignable users and milestones.
 *
 * Non-GitHub repos have no equivalent concept here, so they resolve to empty
 * arrays instead of erroring — the frontend renders an empty picker rather
 * than a failed request.
 */
export const getGitHubRepoMetadataEffect = Effect.fn(
  "repo.getGitHubRepoMetadata",
)(function* (repoId: string) {
  const database = yield* Database;
  const [repo] = yield* database.query((db) =>
    db
      .select({ provider: repoTable.provider })
      .from(repoTable)
      .where(eq(repoTable.id, repoId))
      .limit(1),
  );

  if ((repo as { provider?: string } | undefined)?.provider !== "github") {
    return EMPTY_METADATA;
  }

  const { repo: githubRepo, octokit } =
    yield* getGitHubRepoClientEffect(repoId);
  const target = { owner: githubRepo.owner, repo: githubRepo.name };

  const [labels, assignees, milestones] = yield* Effect.tryPromise({
    try: () =>
      Promise.all([
        octokit.paginate("GET /repos/{owner}/{repo}/labels", {
          ...target,
          per_page: 100,
        }),
        octokit.paginate("GET /repos/{owner}/{repo}/assignees", {
          ...target,
          per_page: 100,
        }),
        Effect.runPromise(listGitHubMilestonesEffect(repoId)),
      ]),
    catch: (cause) => new RepoOperationError({ cause }),
  });

  return {
    labels: labels.map((label) => ({
      name: label.name,
      color: label.color,
      description: label.description ?? null,
    })),
    assignableUsers: assignees.map((user) => ({
      login: user.login,
      avatarUrl: user.avatar_url,
    })),
    milestones: milestones.map((milestone) => ({
      number: milestone.number,
      title: milestone.title,
      state: milestone.state,
      dueOn: milestone.due_on ?? null,
    })),
  };
});

/** Promise boundary (same signature as before the migration). */
const getGitHubRepoMetadata = (repoId: string) =>
  Effect.runPromise(getGitHubRepoMetadataEffect(repoId));

export { getGitHubRepoMetadata };
export default getGitHubRepoMetadata;
