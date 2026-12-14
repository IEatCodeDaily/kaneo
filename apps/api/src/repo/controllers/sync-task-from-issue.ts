import { and, eq } from "drizzle-orm";
import { Effect, Result } from "effect";
import { Database } from "../../database/service";
import {
  boardTable,
  repoIssueTable,
  taskRepoItemLinkTable,
  taskTable,
} from "../../database/schema";
import { RepoConflictError, RepoOperationError } from "../errors";
import { getGitHubRepoClientEffect } from "./manage-github-repo";

const accessLostReason =
  "GitHub access lost — the App may have been uninstalled";

/** The HTTP-ish status a failure carries, across raw/tagged/wrapped shapes. */
function failureStatus(error: unknown): number | undefined {
  const status = (error as { status?: number }).status;
  if (typeof status === "number") return status;
  const staticStatus = (error as { constructor?: { status?: number } })
    .constructor?.status;
  if (typeof staticStatus === "number") return staticStatus;
  const cause = (error as { cause?: unknown }).cause;
  return cause === undefined || cause === null ? undefined : failureStatus(cause);
}

export const markSyncBrokenEffect = Effect.fn("repo.markSyncBroken")(
  function* (linkId: string, reason: string) {
    const database = yield* Database;
    yield* database.query((db) =>
      db
        .update(taskRepoItemLinkTable)
        .set({
          syncBrokenAt: new Date(),
          syncBrokenReason: reason,
        })
        .where(eq(taskRepoItemLinkTable.id, linkId)),
    );
  },
);

/** Promise boundary consumed by webhook handlers (name unchanged). */
const markSyncBroken = (linkId: string, reason: string) =>
  Effect.runPromise(markSyncBrokenEffect(linkId, reason));

export const syncFollowersForIssueEffect = Effect.fn(
  "repo.syncFollowersForIssue",
)(function* ({
  repoIssueId,
  title,
  body,
}: {
  repoIssueId: string;
  title: string;
  body: string | null;
}) {
  const database = yield* Database;
  return yield* database.query((db) =>
    db.transaction(async (tx) => {
      const followers = await tx
        .select({ taskId: taskRepoItemLinkTable.taskId })
        .from(taskRepoItemLinkTable)
        .where(
          and(
            eq(taskRepoItemLinkTable.repoIssueId, repoIssueId),
            eq(taskRepoItemLinkTable.syncEnabled, true),
          ),
        );
      await Promise.all(
        followers.map(({ taskId }) =>
          tx
            .update(taskTable)
            .set({ title, description: body ?? "" })
            .where(eq(taskTable.id, taskId)),
        ),
      );
      await tx
        .update(taskRepoItemLinkTable)
        .set({ syncBrokenAt: null, syncBrokenReason: null })
        .where(
          and(
            eq(taskRepoItemLinkTable.repoIssueId, repoIssueId),
            eq(taskRepoItemLinkTable.syncEnabled, true),
          ),
        );
      return followers;
    }),
  );
});

/** Promise boundary consumed by webhook handlers (name unchanged). */
const syncFollowersForIssue = (input: {
  repoIssueId: string;
  title: string;
  body: string | null;
}) => Effect.runPromise(syncFollowersForIssueEffect(input));

export const syncTaskFromIssueEffect = Effect.fn("repo.syncTaskFromIssue")(
  function* ({
    repoId,
    number,
    taskId,
    organizationId,
  }: {
    repoId: string;
    number: number;
    taskId: string;
    organizationId: string;
  }) {
    const database = yield* Database;
    const [link] = yield* database.query((db) =>
      db
        .select({
          id: taskRepoItemLinkTable.id,
          repoIssueId: taskRepoItemLinkTable.repoIssueId,
        })
        .from(taskRepoItemLinkTable)
        .innerJoin(taskTable, eq(taskRepoItemLinkTable.taskId, taskTable.id))
        .innerJoin(boardTable, eq(taskTable.boardId, boardTable.id))
        .innerJoin(
          repoIssueTable,
          eq(taskRepoItemLinkTable.repoIssueId, repoIssueTable.id),
        )
        .where(
          and(
            eq(taskRepoItemLinkTable.taskId, taskId),
            eq(taskRepoItemLinkTable.syncEnabled, true),
            eq(repoIssueTable.repoId, repoId),
            eq(repoIssueTable.number, number),
            eq(boardTable.organizationId, organizationId),
          ),
        )
        .limit(1),
    );
    if (!link) {
      return yield* new RepoConflictError({
        message: "Task is not a synced follower of this issue",
      });
    }
    const attempted = yield* Effect.result(
      Effect.gen(function* () {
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
        if (
          "pull_request" in issue.data &&
          (issue.data as { pull_request?: unknown }).pull_request
        ) {
          return yield* new RepoConflictError({
            message: "Pull requests cannot be synced as tasks",
          });
        }
        yield* database.query((db) =>
          db.transaction(async (tx) => {
            await tx
              .update(taskTable)
              .set({
                title: (issue.data as { title: string }).title,
                description:
                  (issue.data as { body: string | null }).body ?? "",
              })
              .where(eq(taskTable.id, taskId));
            await tx
              .update(taskRepoItemLinkTable)
              .set({ syncBrokenAt: null, syncBrokenReason: null })
              .where(eq(taskRepoItemLinkTable.id, link.id));
          }),
        );
        return yield* database.query((db) =>
          db.query.taskTable.findFirst({
            where: eq(taskTable.id, taskId),
          }),
        );
      }),
    );
    if (Result.isFailure(attempted)) {
      const status = failureStatus(attempted.failure);
      if (status === 403 || status === 404) {
        yield* markSyncBrokenEffect(link.id, accessLostReason);
      }
      return yield* attempted.failure;
    }
    return attempted.success;
  },
);

/** Promise boundary (same signature as before the migration). */
const syncTaskFromIssue = (input: {
  repoId: string;
  number: number;
  taskId: string;
  organizationId: string;
}) => Effect.runPromise(syncTaskFromIssueEffect(input));

export { syncTaskFromIssue, markSyncBroken, syncFollowersForIssue };
export { accessLostReason };
