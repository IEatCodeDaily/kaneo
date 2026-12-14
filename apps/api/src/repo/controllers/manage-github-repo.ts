import { eq } from "drizzle-orm";
import { Effect, Result } from "effect";
import { Octokit } from "octokit";
import { repoTable, userTable } from "../../database/schema";
import { Database } from "../../database/service";
import { getUsableDelegatedToken } from "../../github-delegation";
import {
  getGithubApp,
  getInstallationOctokit,
} from "../../plugins/github/utils/github-app";
import {
  GitHubAppError,
  RepoConflictError,
  RepoNotFoundError,
  RepoOperationError,
  RepoValidationError,
} from "../errors";
import {
  syncGitHubIssue,
  syncGitHubRepo,
  syncGitHubRepoEffect,
} from "../services/sync-github-repo";
import { getRepoIssueEffect } from "./get-repo-issue";
import { getRepoPullRequestEffect } from "./get-repo-pull-request";
import {
  formatGitHubCommentBody,
  selectGitHubCommentAuthor,
} from "./github-comment-author-policy";

type GitHubItemKind = "issue" | "pullRequest";

type UpdateGitHubItemInput = {
  title?: string;
  body?: string | null;
  state?: "open" | "closed";
  labels?: string[];
  assignees?: string[];
  milestone?: number | null;
};

function configuredInstallationId(
  repo: typeof repoTable.$inferSelect,
): number | null {
  const config = (repo.config ?? {}) as { installationId?: number | string };
  const raw = config.installationId;
  const installationId = typeof raw === "string" ? Number(raw) : raw;
  return installationId && Number.isInteger(installationId)
    ? installationId
    : null;
}

/**
 * Resolve the live installation ID that can actually reach this repo.
 *
 * A repo's `config.installationId` is a cache, and it goes stale the moment the
 * user uninstalls/reinstalls the GitHub App (GitHub issues a brand new
 * installation ID each time). The old ID then 404s on every token request,
 * which surfaced as blanket 500s across the repo UI.
 *
 * Strategy: ask the App which installation owns `repo.owner`, and persist that
 * so subsequent calls stay cheap. Fall back to the cached ID only if the
 * lookup fails for an unrelated reason.
 */
export const resolveInstallationIdEffect = Effect.fn(
  "repo.resolveInstallationId",
)(function* (repo: typeof repoTable.$inferSelect) {
  const cached = configuredInstallationId(repo);
  const app = getGithubApp();
  if (!app) {
    if (cached) return cached;
    return yield* new GitHubAppError({
      message: "GitHub App is not configured on this instance",
    });
  }

  // Works for both user- and organization-owned accounts.
  const lookup = yield* Effect.result(
    Effect.tryPromise({
      try: () =>
        app.octokit.request("GET /users/{username}/installation", {
          username: repo.owner,
        }),
      catch: (cause) => new RepoOperationError({ cause }),
    }),
  );
  let liveId: number | null = null;
  if (Result.isSuccess(lookup)) {
    liveId = lookup.success.data.id;
  } else {
    const status = (lookup.failure.cause as { status?: number }).status;
    if (status !== 404) return yield* lookup.failure;
  }

  if (!liveId) {
    return yield* new GitHubAppError({
      message: `The Kaneo GitHub App is not installed on "${repo.owner}". Install it for that account, then reload.`,
    });
  }

  if (liveId !== cached) {
    const database = yield* Database;
    // Self-heal the cache so we stop hammering a dead installation.
    yield* database.query((db) =>
      db
        .update(repoTable)
        .set({
          config: { ...(repo.config ?? {}), installationId: liveId },
          updatedAt: new Date(),
        })
        .where(eq(repoTable.id, repo.id)),
    );
  }

  return liveId;
});

/** Promise boundary consumed by the sync services (name unchanged). */
const resolveInstallationId = (repo: typeof repoTable.$inferSelect) =>
  Effect.runPromise(resolveInstallationIdEffect(repo));

export { resolveInstallationId };

/**
 * Reconcile an issue's assignees to an exact list.
 *
 * The pinned Octokit build has addAssignees/removeAssignees but no
 * setAssignees, so calling setAssignees threw a TypeError and every
 * assignee change failed.
 */
async function setGitHubAssignees({
  octokit,
  owner,
  repo,
  issue_number,
  assignees,
}: {
  octokit: Awaited<ReturnType<typeof getInstallationOctokit>>;
  owner: string;
  repo: string;
  issue_number: number;
  assignees: string[];
}) {
  const { data } = await octokit.rest.issues.get({ owner, repo, issue_number });
  const current = (data.assignees ?? []).map((user) => user.login);
  const desired = [...new Set(assignees)];
  const toAdd = desired.filter((login) => !current.includes(login));
  const toRemove = current.filter((login) => !desired.includes(login));

  if (toRemove.length > 0) {
    await octokit.rest.issues.removeAssignees({
      owner,
      repo,
      issue_number,
      assignees: toRemove,
    });
  }
  if (toAdd.length > 0) {
    await octokit.rest.issues.addAssignees({
      owner,
      repo,
      issue_number,
      assignees: toAdd,
    });
  }
}

export const getGitHubRepoClientEffect = Effect.fn("repo.getGitHubRepoClient")(
  function* (repoId: string) {
    const database = yield* Database;
    const repo = yield* database.query((db) =>
      db.query.repoTable.findFirst({
        where: eq(repoTable.id, repoId),
      }),
    );
    if (!repo) {
      return yield* new RepoNotFoundError({ message: "Repo not found" });
    }
    if (repo.provider !== "github") {
      return yield* new RepoValidationError({
        message: "GitHub mutations are only supported for GitHub repos",
      });
    }

    const installationId = yield* resolveInstallationIdEffect(repo);
    const octokit = yield* Effect.tryPromise({
      try: () => getInstallationOctokit(installationId),
      catch: (cause) => new RepoOperationError({ cause }),
    });

    return { repo, octokit };
  },
);

/** Promise boundary (same signature as before the migration). */
const getGitHubRepoClient = (repoId: string) =>
  Effect.runPromise(getGitHubRepoClientEffect(repoId));

export { getGitHubRepoClient };

export const updateGitHubItemEffect = Effect.fn("repo.updateGitHubItem")(
  function* ({
    repoId,
    number,
    kind,
    updates,
    userId,
  }: {
    repoId: string;
    number: number;
    kind: GitHubItemKind;
    updates: UpdateGitHubItemInput;
    userId?: string;
  }) {
    if (Object.keys(updates).length === 0) {
      return yield* new RepoValidationError({
        message: "At least one field is required",
      });
    }

    // Attribute the change to the acting member, not the Kaneo App bot.
    const { repo, octokit } = yield* getActingOctokitEffect(repoId, userId);
    const issue_number = number;

    // Batch every field change concurrently instead of serially: GitHub's issue
    // update, labels, and assignees are independent endpoints.
    yield* Effect.tryPromise({
      try: () =>
        Promise.all([
          updates.title !== undefined ||
          updates.body !== undefined ||
          updates.state !== undefined ||
          updates.milestone !== undefined
            ? octokit.rest.issues.update({
                owner: repo.owner,
                repo: repo.name,
                issue_number,
                title: updates.title,
                body: updates.body,
                state: updates.state,
                milestone: updates.milestone,
              })
            : Promise.resolve(),
          updates.labels === undefined
            ? Promise.resolve()
            : octokit.rest.issues.setLabels({
                owner: repo.owner,
                repo: repo.name,
                issue_number,
                labels: updates.labels,
              }),
          // This Octokit build exposes addAssignees/removeAssignees but no
          // setAssignees, so reconcile the desired list against the current one.
          updates.assignees === undefined
            ? Promise.resolve()
            : setGitHubAssignees({
                octokit,
                owner: repo.owner,
                repo: repo.name,
                issue_number,
                assignees: updates.assignees,
              }),
        ]),
      catch: (cause) => new RepoOperationError({ cause }),
    });

    // A full repo re-sync made every metadata edit wait on all issues and PRs.
    // Return the fresh single item instead and let the mirror catch up in the
    // background, so the UI responds immediately.
    void syncGitHubRepo(repoId).catch((error) => {
      console.error("[updateGitHubItem] background sync failed", error);
    });

    return kind === "issue"
      ? yield* getRepoIssueEffect(repoId, number)
      : yield* getRepoPullRequestEffect(repoId, number);
  },
);

/** Promise boundary (same signature as before the migration). */
const updateGitHubItem = (input: {
  repoId: string;
  number: number;
  kind: GitHubItemKind;
  updates: UpdateGitHubItemInput;
  userId?: string;
}) => Effect.runPromise(updateGitHubItemEffect(input));

export { updateGitHubItem };

/**
 * Prefer the acting member's delegated GitHub token so writes are attributed to
 * them instead of the Kaneo App bot. Falls back to the installation token when
 * the user hasn't connected their GitHub account (or the grant was revoked).
 */
export const getActingOctokitEffect = Effect.fn("repo.getActingOctokit")(
  function* (repoId: string, userId?: string) {
    const { repo, octokit: installationOctokit } =
      yield* getGitHubRepoClientEffect(repoId);
    if (!userId) {
      return { repo, octokit: installationOctokit, actedAsUser: false };
    }

    // Refreshes the 8h App user token when needed; null means no delegation.
    const delegatedToken = yield* Effect.tryPromise({
      try: () => getUsableDelegatedToken(userId),
      catch: (cause) => new RepoOperationError({ cause }),
    });
    const grant = delegatedToken ? { accessToken: delegatedToken } : undefined;

    if (!grant?.accessToken) {
      return { repo, octokit: installationOctokit, actedAsUser: false };
    }

    return {
      repo,
      octokit: new Octokit({ auth: grant.accessToken }),
      actedAsUser: true,
    };
  },
);

/** Promise boundary (same signature as before the migration). */
const getActingOctokit = (repoId: string, userId?: string) =>
  Effect.runPromise(getActingOctokitEffect(repoId, userId));

export { getActingOctokit };

export const createGitHubItemCommentEffect = Effect.fn(
  "repo.createGitHubItemComment",
)(function* ({
  repoId,
  number,
  body,
  userId,
}: {
  repoId: string;
  number: number;
  body: string;
  userId: string;
}) {
  const { repo, octokit: installationOctokit } =
    yield* getGitHubRepoClientEffect(repoId);
  const result = yield* createGitHubCommentEffect({
    owner: repo.owner,
    repo: repo.name,
    number,
    body,
    userId,
    installationOctokit,
  });

  /*
    Refresh the mirror's comment count for THIS issue only. This used to call
    syncGitHubRepo(repoId) — a full re-mirror that paginates every issue and
    every pull request in the repository — inside the comment request, so
    posting one comment on a synced task took as long as an initial repo sync.
    Fire-and-forget: the comment is already on GitHub, and a count refresh is
    not worth holding the response for (same pattern as the background sync
    kick-off above).
  */
  void installationOctokit
    .request("GET /repos/{owner}/{repo}/issues/{issue_number}", {
      owner: repo.owner,
      repo: repo.name,
      issue_number: number,
    })
    .then(({ data: issue }) =>
      syncGitHubIssue(repoId, issue as Record<string, unknown>),
    )
    .catch((error) => {
      console.warn("Failed to refresh mirrored issue after comment", error);
    });
  return result;
});

/** Promise boundary consumed by the activity module (name unchanged). */
const createGitHubItemComment = (input: {
  repoId: string;
  number: number;
  body: string;
  userId: string;
}) => Effect.runPromise(createGitHubItemCommentEffect(input));

export { createGitHubItemComment };

export const createGitHubCommentEffect = Effect.fn("repo.createGitHubComment")(
  function* ({
    owner,
    repo,
    number,
    body,
    userId,
    installationOctokit,
    fallbackToInstallation = false,
  }: {
    owner: string;
    repo: string;
    number: number;
    body: string;
    userId: string;
    installationOctokit: Octokit;
    fallbackToInstallation?: boolean;
  }) {
    // This is deliberately a dedicated grant, separate from sign-in OAuth.
    // Sign-in commonly has user:email only; delegated identity has repo scope.
    // Refreshes the 8h App user token when needed; null means no delegation, so
    // the caller falls back to the app instead of posting with a dead token.
    const delegatedAccessToken = yield* Effect.tryPromise({
      try: () => getUsableDelegatedToken(userId),
      catch: (cause) => new RepoOperationError({ cause }),
    });
    const githubAccount = delegatedAccessToken
      ? { accessToken: delegatedAccessToken }
      : undefined;
    const database = yield* Database;
    const [user] = yield* database.query((db) =>
      db
        .select({ name: userTable.name })
        .from(userTable)
        .where(eq(userTable.id, userId))
        .limit(1),
    );

    // A delegated grant makes the GitHub user the real author. When that grant is
    // an App user token, GitHub itself renders "with <App>" provenance, so Kaneo
    // adds no footer — a manual one would duplicate what GitHub already shows.
    // Only the App-installation fallback needs an attribution line, because there
    // the author is the bot rather than the person.
    let octokit = installationOctokit;
    let { author } = selectGitHubCommentAuthor(
      Boolean(githubAccount?.accessToken),
    );
    // Attribution is applied on both paths: the delegated comment is authored by
    // the real user, but the trailing line still records that it came from Kaneo.
    const commentBody = formatGitHubCommentBody(body, user?.name);
    if (githubAccount?.accessToken) {
      octokit = new Octokit({ auth: githubAccount.accessToken });
    }

    type CreateCommentResponse = Awaited<
      ReturnType<typeof octokit.rest.issues.createComment>
    >["data"];
    const posted = yield* Effect.result(
      Effect.tryPromise({
        try: () =>
          octokit.rest.issues.createComment({
            owner,
            repo,
            issue_number: number,
            body: commentBody,
          }),
        catch: (cause) => new RepoOperationError({ cause }),
      }),
    );
    let data: CreateCommentResponse;
    if (Result.isSuccess(posted)) {
      data = posted.success.data;
    } else {
      if (!fallbackToInstallation || !githubAccount?.accessToken) {
        return yield* posted.failure;
      }
      // The body already carries attribution, so the fallback reuses it as-is.
      author = "github-app";
      const fallback = yield* Effect.tryPromise({
        try: () =>
          installationOctokit.rest.issues.createComment({
            owner,
            repo,
            issue_number: number,
            body: commentBody,
          }),
        catch: (cause) => new RepoOperationError({ cause }),
      });
      data = fallback.data;
    }
    return {
      id: String(data.id),
      url: data.html_url,
      createdAt: new Date(data.created_at),
      author,
    };
  },
);

/** Promise boundary consumed by the GitHub plugin (name unchanged). */
const createGitHubComment = (input: {
  owner: string;
  repo: string;
  number: number;
  body: string;
  userId: string;
  installationOctokit: Octokit;
  fallbackToInstallation?: boolean;
}) => Effect.runPromise(createGitHubCommentEffect(input));

export { createGitHubComment };

export const mergeGitHubPullRequestEffect = Effect.fn(
  "repo.mergeGitHubPullRequest",
)(function* ({
  repoId,
  number,
  method,
}: {
  repoId: string;
  number: number;
  method?: "merge" | "squash" | "rebase";
}) {
  const { repo, octokit } = yield* getGitHubRepoClientEffect(repoId);
  const merged = yield* Effect.tryPromise({
    try: () =>
      octokit.rest.pulls.merge({
        owner: repo.owner,
        repo: repo.name,
        pull_number: number,
        merge_method: method,
      }),
    catch: (cause) => new RepoOperationError({ cause }),
  });

  if (!merged.data.merged) {
    return yield* new RepoConflictError({
      message: merged.data.message || "GitHub pull request could not be merged",
    });
  }

  yield* syncGitHubRepoEffect(repoId);
  return yield* getRepoPullRequestEffect(repoId, number);
});

/** Promise boundary (same signature as before the migration). */
const mergeGitHubPullRequest = (input: {
  repoId: string;
  number: number;
  method?: "merge" | "squash" | "rebase";
}) => Effect.runPromise(mergeGitHubPullRequestEffect(input));

export { mergeGitHubPullRequest };
