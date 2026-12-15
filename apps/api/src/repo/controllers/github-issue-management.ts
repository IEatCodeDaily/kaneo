import { Effect, Result } from "effect";
import {
  GitHubAppError,
  RepoOperationError,
  RepoValidationError,
} from "../errors";
import { syncGitHubRepoEffect } from "../services/sync-github-repo";
import { getRepoIssueEffect } from "./get-repo-issue";
import {
  getActingOctokitEffect,
  getGitHubRepoClientEffect,
} from "./manage-github-repo";

type CloseReason = "completed" | "not_planned";

/** The HTTP-ish status a failure carries, across raw/tagged/wrapped shapes. */
function failureStatus(error: unknown): number | undefined {
  const cause = (error as { cause?: unknown }).cause;
  if (cause !== undefined && cause !== null) {
    const causeStatus = failureStatus(cause);
    if (causeStatus !== undefined) return causeStatus;
  }
  const status = (error as { status?: number }).status;
  if (typeof status === "number") return status;
  const staticStatus = (error as { constructor?: { status?: number } })
    .constructor?.status;
  return typeof staticStatus === "number" ? staticStatus : undefined;
}

export const closeGitHubIssueEffect = Effect.fn("repo.closeGitHubIssue")(
  function* ({
    repoId,
    number,
    reason,
  }: {
    repoId: string;
    number: number;
    reason: CloseReason;
  }) {
    const { repo, octokit } = yield* getGitHubRepoClientEffect(repoId);
    yield* Effect.tryPromise({
      try: () =>
        octokit.request("PATCH /repos/{owner}/{repo}/issues/{issue_number}", {
          owner: repo.owner,
          repo: repo.name,
          issue_number: number,
          state: "closed",
          state_reason: reason,
        }),
      catch: (cause) => new RepoOperationError({ cause }),
    });
    yield* syncGitHubRepoEffect(repoId);
    return yield* getRepoIssueEffect(repoId, number);
  },
);

/** Promise boundary (same signature as before the migration). */
const closeGitHubIssue = (input: {
  repoId: string;
  number: number;
  reason: CloseReason;
}) => Effect.runPromise(closeGitHubIssueEffect(input));

/** Reopen a mirrored issue using the member's delegated GitHub identity. */
export const reopenGitHubIssueEffect = Effect.fn("repo.reopenGitHubIssue")(
  function* ({
    repoId,
    number,
    userId,
  }: {
    repoId: string;
    number: number;
    userId: string;
  }) {
    const { repo, octokit } = yield* getActingOctokitEffect(repoId, userId);
    yield* Effect.tryPromise({
      try: () =>
        octokit.rest.issues.update({
          owner: repo.owner,
          repo: repo.name,
          issue_number: number,
          state: "open",
        }),
      catch: (cause) => new RepoOperationError({ cause }),
    });
    yield* syncGitHubRepoEffect(repoId);
    return yield* getRepoIssueEffect(repoId, number);
  },
);

/** Promise boundary (same signature as before the migration). */
const reopenGitHubIssue = (input: {
  repoId: string;
  number: number;
  userId: string;
}) => Effect.runPromise(reopenGitHubIssueEffect(input));

const getIssueNodeIdEffect = Effect.fn("repo.getIssueNodeId")(function* (
  repoId: string,
  number: number,
) {
  const { repo, octokit } = yield* getGitHubRepoClientEffect(repoId);
  const issue = yield* Effect.tryPromise({
    try: () =>
      octokit.rest.issues.get({
        owner: repo.owner,
        repo: repo.name,
        issue_number: number,
      }),
    catch: (cause) => new RepoOperationError({ cause }),
  });
  const nodeId = (issue.data as { node_id?: string }).node_id;
  if (!nodeId) {
    return yield* new GitHubAppError({
      message: "GitHub did not return an issue node ID",
    });
  }
  return { nodeId, octokit };
});

const getIssueIdEffect = Effect.fn("repo.getIssueId")(function* (
  repoId: string,
  number: number,
) {
  const { repo, octokit } = yield* getGitHubRepoClientEffect(repoId);
  const issue = yield* Effect.tryPromise({
    try: () =>
      octokit.rest.issues.get({
        owner: repo.owner,
        repo: repo.name,
        issue_number: number,
      }),
    catch: (cause) => new RepoOperationError({ cause }),
  });
  return { id: (issue.data as { id: number }).id, octokit, repo };
});

/**
 * Sub-issues use REST ids (not node ids) and are only available on repos where
 * GitHub has enabled the feature, so surface a clear error instead of a 404.
 */
export const addGitHubSubIssueEffect = Effect.fn("repo.addGitHubSubIssue")(
  function* ({
    repoId,
    number,
    subIssueNumber,
  }: {
    repoId: string;
    number: number;
    subIssueNumber: number;
  }) {
    if (number === subIssueNumber) {
      return yield* new RepoValidationError({
        message: "An issue cannot be its own sub-issue",
      });
    }
    const [parent, child] = yield* Effect.all(
      [
        getIssueIdEffect(repoId, number),
        getIssueIdEffect(repoId, subIssueNumber),
      ],
      { concurrency: "unbounded" },
    );
    const linked = yield* Effect.result(
      Effect.tryPromise({
        try: () =>
          parent.octokit.request(
            "POST /repos/{owner}/{repo}/issues/{issue_number}/sub_issues",
            {
              owner: parent.repo.owner,
              repo: parent.repo.name,
              issue_number: number,
              sub_issue_id: child.id,
            },
          ),
        catch: (cause) => new RepoOperationError({ cause }),
      }),
    );
    if (Result.isFailure(linked)) {
      const status = failureStatus(linked.failure);
      if (status === 404 || status === 410 || status === 422) {
        return yield* new GitHubAppError({
          message:
            "GitHub rejected this sub-issue. The repository may not have sub-issues enabled, or the issue is already linked.",
        });
      }
      return yield* linked.failure;
    }
    yield* syncGitHubRepoEffect(repoId);
    return yield* getRepoIssueEffect(repoId, number);
  },
);

/** Promise boundary (same signature as before the migration). */
const addGitHubSubIssue = (input: {
  repoId: string;
  number: number;
  subIssueNumber: number;
}) => Effect.runPromise(addGitHubSubIssueEffect(input));

export const removeGitHubSubIssueEffect = Effect.fn(
  "repo.removeGitHubSubIssue",
)(function* ({
  repoId,
  number,
  subIssueNumber,
}: {
  repoId: string;
  number: number;
  subIssueNumber: number;
}) {
  const [parent, child] = yield* Effect.all(
    [
      getIssueIdEffect(repoId, number),
      getIssueIdEffect(repoId, subIssueNumber),
    ],
    { concurrency: "unbounded" },
  );
  yield* Effect.tryPromise({
    try: () =>
      parent.octokit.request(
        "DELETE /repos/{owner}/{repo}/issues/{issue_number}/sub_issue",
        {
          owner: parent.repo.owner,
          repo: parent.repo.name,
          issue_number: number,
          sub_issue_id: child.id,
        },
      ),
    catch: (cause) => new RepoOperationError({ cause }),
  });
  yield* syncGitHubRepoEffect(repoId);
  return yield* getRepoIssueEffect(repoId, number);
});

/** Promise boundary (same signature as before the migration). */
const removeGitHubSubIssue = (input: {
  repoId: string;
  number: number;
  subIssueNumber: number;
}) => Effect.runPromise(removeGitHubSubIssueEffect(input));

export const markGitHubIssueDuplicateEffect = Effect.fn(
  "repo.markGitHubIssueDuplicate",
)(function* ({
  repoId,
  number,
  canonicalNumber,
}: {
  repoId: string;
  number: number;
  canonicalNumber: number;
}) {
  if (number === canonicalNumber) {
    return yield* new RepoValidationError({
      message: "An issue cannot duplicate itself",
    });
  }
  const [duplicate, canonical] = yield* Effect.all(
    [
      getIssueNodeIdEffect(repoId, number),
      getIssueNodeIdEffect(repoId, canonicalNumber),
    ],
    { concurrency: "unbounded" },
  );
  yield* Effect.tryPromise({
    try: () =>
      duplicate.octokit.graphql(
        "mutation($duplicateId: ID!, $canonicalId: ID!) { markIssueAsDuplicate(input: {duplicateId: $duplicateId, canonicalId: $canonicalId}) { issue { id } } }",
        { duplicateId: duplicate.nodeId, canonicalId: canonical.nodeId },
      ),
    catch: (cause) => new RepoOperationError({ cause }),
  });
  yield* syncGitHubRepoEffect(repoId);
  return yield* getRepoIssueEffect(repoId, number);
});

/** Promise boundary (same signature as before the migration). */
const markGitHubIssueDuplicate = (input: {
  repoId: string;
  number: number;
  canonicalNumber: number;
}) => Effect.runPromise(markGitHubIssueDuplicateEffect(input));

export const unmarkGitHubIssueDuplicateEffect = Effect.fn(
  "repo.unmarkGitHubIssueDuplicate",
)(function* ({ repoId, number }: { repoId: string; number: number }) {
  const issue = yield* getIssueNodeIdEffect(repoId, number);
  yield* Effect.tryPromise({
    try: () =>
      issue.octokit.graphql(
        "mutation($issueId: ID!) { undoMarkIssueAsDuplicate(input: {issueId: $issueId}) { issue { id } } }",
        { issueId: issue.nodeId },
      ),
    catch: (cause) => new RepoOperationError({ cause }),
  });
  yield* syncGitHubRepoEffect(repoId);
  return yield* getRepoIssueEffect(repoId, number);
});

/** Promise boundary (same signature as before the migration). */
const unmarkGitHubIssueDuplicate = (input: {
  repoId: string;
  number: number;
}) => Effect.runPromise(unmarkGitHubIssueDuplicateEffect(input));

export const listGitHubMilestonesEffect = Effect.fn(
  "repo.listGitHubMilestones",
)(function* (repoId: string) {
  const { repo, octokit } = yield* getGitHubRepoClientEffect(repoId);
  return yield* Effect.tryPromise({
    try: () =>
      octokit.paginate("GET /repos/{owner}/{repo}/milestones", {
        owner: repo.owner,
        repo: repo.name,
        state: "all",
        per_page: 100,
      }),
    catch: (cause) => new RepoOperationError({ cause }),
  });
});

/** Promise boundary (same signature as before the migration). */
const listGitHubMilestones = (repoId: string) =>
  Effect.runPromise(listGitHubMilestonesEffect(repoId));

export const createGitHubMilestoneEffect = Effect.fn(
  "repo.createGitHubMilestone",
)(function* (
  repoId: string,
  input: { title: string; description?: string; dueOn?: string },
) {
  const { repo, octokit } = yield* getGitHubRepoClientEffect(repoId);
  const created = yield* Effect.tryPromise({
    try: () =>
      octokit.rest.issues.createMilestone({
        owner: repo.owner,
        repo: repo.name,
        title: input.title,
        description: input.description,
        due_on: input.dueOn,
      }),
    catch: (cause) => new RepoOperationError({ cause }),
  });
  return created.data;
});

/** Promise boundary (same signature as before the migration). */
const createGitHubMilestone = (
  repoId: string,
  input: { title: string; description?: string; dueOn?: string },
) => Effect.runPromise(createGitHubMilestoneEffect(repoId, input));

export const updateGitHubMilestoneEffect = Effect.fn(
  "repo.updateGitHubMilestone",
)(function* (
  repoId: string,
  number: number,
  input: {
    title?: string;
    description?: string | null;
    dueOn?: string | null;
    state?: "open" | "closed";
  },
) {
  const { repo, octokit } = yield* getGitHubRepoClientEffect(repoId);
  const updated = yield* Effect.tryPromise({
    try: () =>
      octokit.request({
        method: "PATCH",
        url: "/repos/{owner}/{repo}/milestones/{milestone_number}",
        owner: repo.owner,
        repo: repo.name,
        milestone_number: number,
        title: input.title,
        description: input.description,
        due_on: input.dueOn,
        state: input.state,
      }),
    catch: (cause) => new RepoOperationError({ cause }),
  });
  return updated.data;
});

/** Promise boundary (same signature as before the migration). */
const updateGitHubMilestone = (
  repoId: string,
  number: number,
  input: {
    title?: string;
    description?: string | null;
    dueOn?: string | null;
    state?: "open" | "closed";
  },
) => Effect.runPromise(updateGitHubMilestoneEffect(repoId, number, input));

export {
  addGitHubSubIssue,
  closeGitHubIssue,
  createGitHubMilestone,
  listGitHubMilestones,
  markGitHubIssueDuplicate,
  removeGitHubSubIssue,
  reopenGitHubIssue,
  unmarkGitHubIssueDuplicate,
  updateGitHubMilestone,
};
