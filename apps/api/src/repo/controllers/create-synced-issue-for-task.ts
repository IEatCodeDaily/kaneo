import { and, eq } from "drizzle-orm";
import { Effect, Result } from "effect";
import {
  boardTable,
  repoIssueTable,
  repoTable,
  taskRepoItemLinkTable,
  taskTable,
} from "../../database/schema";
import { Database } from "../../database/service";
import { TaskNotFoundError } from "../../task/errors";
import {
  RepoConflictError,
  RepoNotFoundError,
  RepoOperationError,
  RepoSyncError,
} from "../errors";
import { syncGitHubIssueEffect } from "../services/sync-github-repo";
import { getActingOctokitEffect } from "./manage-github-repo";

/**
 * Creates a real GitHub issue from an existing Kaneo task and makes the task
 * follow it.
 *
 * This is the inverse of addSyncedTask(): there, GitHub already had the issue.
 * Here Kaneo owns the content first, so the task's title/description seed the
 * issue, and from then on GitHub is authoritative — the same contract every
 * other follower obeys.
 *
 * The unique index task_single_synced_issue_idx allows only one synced issue per
 * task, so a task that already follows an issue is rejected before we write to
 * GitHub. Never create a remote issue we can't link.
 */
export const createSyncedIssueForTaskEffect = Effect.fn(
  "repo.createSyncedIssueForTask",
)(function* ({
  taskId,
  repoId,
  organizationId,
  userId,
}: {
  taskId: string;
  repoId: string;
  organizationId: string;
  userId?: string;
}) {
  const database = yield* Database;
  const [task] = yield* database.query((db) =>
    db
      .select({
        id: taskTable.id,
        title: taskTable.title,
        description: taskTable.description,
        boardId: taskTable.boardId,
      })
      .from(taskTable)
      .innerJoin(boardTable, eq(taskTable.boardId, boardTable.id))
      .where(
        and(
          eq(taskTable.id, taskId),
          eq(boardTable.organizationId, organizationId),
        ),
      )
      .limit(1),
  );
  if (!task) {
    return yield* new TaskNotFoundError({ message: "Task not found" });
  }

  const [repo] = yield* database.query((db) =>
    db
      .select({ id: repoTable.id })
      .from(repoTable)
      .where(
        and(
          eq(repoTable.id, repoId),
          eq(repoTable.organizationId, organizationId),
        ),
      )
      .limit(1),
  );
  if (!repo) {
    return yield* new RepoNotFoundError({ message: "Repo not found" });
  }

  // Reject before touching GitHub so a failure can't orphan a remote issue.
  const [alreadySynced] = yield* database.query((db) =>
    db
      .select({ id: taskRepoItemLinkTable.id })
      .from(taskRepoItemLinkTable)
      .where(
        and(
          eq(taskRepoItemLinkTable.taskId, taskId),
          eq(taskRepoItemLinkTable.syncEnabled, true),
        ),
      )
      .limit(1),
  );
  if (alreadySynced) {
    return yield* new RepoConflictError({
      message: "This task already follows a GitHub issue",
    });
  }

  // Attribute the issue to the acting member when they have delegated access,
  // falling back to the Kaneo App installation.
  const { repo: githubRepo, octokit } = yield* getActingOctokitEffect(
    repoId,
    userId,
  );

  const created = yield* Effect.tryPromise({
    try: () =>
      octokit.rest.issues.create({
        owner: githubRepo.owner,
        repo: githubRepo.name,
        title: task.title,
        body: task.description ?? "",
      }),
    catch: (cause) => new RepoOperationError({ cause }),
  });
  const { data } = created;

  // Mirror just this issue. A full syncGitHubRepo() re-paginates every issue
  // and PR, which on a real repo exceeds the edge proxy timeout and would
  // strand the freshly created GitHub issue with no local row to link.
  const mirrored = yield* Effect.result(
    syncGitHubIssueEffect(repoId, data as unknown as Record<string, unknown>),
  );
  if (Result.isFailure(mirrored)) {
    // The remote issue already exists; a mirror failure must say so plainly
    // rather than surfacing as an anonymous 500.
    console.error("[create-synced-issue] mirror failed", mirrored.failure);
    return yield* new RepoSyncError({
      message: `Created GitHub issue #${data.number} (${data.html_url}) but mirroring it failed: ${
        mirrored.failure instanceof Error
          ? mirrored.failure.message
          : String(mirrored.failure)
      }`,
    });
  }

  const [row] = yield* database.query((db) =>
    db
      .select({ id: repoIssueTable.id, number: repoIssueTable.number })
      .from(repoIssueTable)
      .where(
        and(
          eq(repoIssueTable.repoId, repoId),
          eq(repoIssueTable.number, data.number),
        ),
      )
      .limit(1),
  );
  if (!row) {
    return yield* new RepoSyncError({
      message: `Created GitHub issue #${data.number} but it did not mirror into Stellarc`,
    });
  }

  // A plain insert is correct here: the "already follows an issue" case was
  // rejected above, and the (task_id, repo_issue_id) unique constraint is not
  // usable as an ON CONFLICT target because repo_pull_request_id is nullable.
  const inserted = yield* Effect.result(
    database.query((db) =>
      db.insert(taskRepoItemLinkTable).values({
        taskId: task.id,
        repoIssueId: row.id,
        syncEnabled: true,
      }),
    ),
  );
  if (Result.isFailure(inserted)) {
    console.error("[create-synced-issue] link insert failed", inserted.failure);
    return yield* new RepoSyncError({
      message: `Created and mirrored GitHub issue #${row.number} but linking it to the task failed: ${
        inserted.failure instanceof Error
          ? inserted.failure.message
          : String(inserted.failure)
      }`,
    });
  }

  return {
    taskId: task.id,
    repoId,
    issueId: row.id,
    number: row.number,
    htmlUrl: data.html_url,
  };
});

/** Promise boundary (same signature as before the migration). */
const createSyncedIssueForTask = (input: {
  taskId: string;
  repoId: string;
  organizationId: string;
  userId?: string;
}) => Effect.runPromise(createSyncedIssueForTaskEffect(input));

export { createSyncedIssueForTask };
