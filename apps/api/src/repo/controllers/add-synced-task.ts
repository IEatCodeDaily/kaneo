import { and, eq, max } from "drizzle-orm";
import { Effect } from "effect";
import { getBoardAssigneeEffect } from "../../board/assignee";
import { StatusNotFoundError } from "../../column/errors";
import {
  boardTable,
  columnTable,
  repoIssueTable,
  taskRepoItemLinkTable,
  taskTable,
} from "../../database/schema";
import { Database } from "../../database/service";
import { BoardNotFoundError } from "../../task/errors";
import {
  RepoConflictError,
  RepoItemNotFoundError,
  RepoOperationError,
} from "../errors";

export const addSyncedTaskEffect = Effect.fn("repo.addSyncedTask")(function* ({
  repoId,
  number,
  boardId,
  columnId,
  organizationId,
}: {
  repoId: string;
  number: number;
  boardId: string;
  columnId?: string;
  organizationId: string;
}) {
  const database = yield* Database;
  const [issue] = yield* database.query((db) =>
    db
      .select()
      .from(repoIssueTable)
      .where(
        and(
          eq(repoIssueTable.repoId, repoId),
          eq(repoIssueTable.number, number),
        ),
      )
      .limit(1),
  );
  if (!issue) {
    return yield* new RepoItemNotFoundError({ message: "Issue not found" });
  }
  const [board] = yield* database.query((db) =>
    db
      .select({ id: boardTable.id })
      .from(boardTable)
      .where(
        and(
          eq(boardTable.id, boardId),
          eq(boardTable.organizationId, organizationId),
        ),
      )
      .limit(1),
  );
  if (!board) {
    return yield* new BoardNotFoundError({ message: "Board not found" });
  }
  const [existing] = yield* database.query((db) =>
    db
      .select({ taskId: taskTable.id })
      .from(taskRepoItemLinkTable)
      .innerJoin(taskTable, eq(taskRepoItemLinkTable.taskId, taskTable.id))
      .where(
        and(
          eq(taskRepoItemLinkTable.repoIssueId, issue.id),
          eq(taskRepoItemLinkTable.syncEnabled, true),
          eq(taskTable.boardId, boardId),
        ),
      )
      .limit(1),
  );
  if (existing) {
    return yield* new RepoConflictError({
      message: `Board already follows this issue with task ${existing.taskId}`,
    });
  }
  let column: typeof columnTable.$inferSelect | undefined;
  if (columnId) {
    column = yield* database.query((db) =>
      db.query.columnTable.findFirst({
        where: and(
          eq(columnTable.id, columnId),
          eq(columnTable.boardId, boardId),
        ),
      }),
    );
    if (!column) {
      return yield* new StatusNotFoundError({
        message: "Column not found on this board",
      });
    }
  }
  const [maxResult] = yield* database.query((db) =>
    db
      .select({
        position: max(taskTable.position),
        number: max(taskTable.number),
      })
      .from(taskTable)
      .where(eq(taskTable.boardId, boardId)),
  );
  const assignee = yield* getBoardAssigneeEffect(boardId);
  const [task] = yield* database.query((db) =>
    db
      .insert(taskTable)
      .values({
        ...assignee,
        boardId,
        columnId: column?.id ?? null,
        status: column?.slug ?? "to-do",
        title: (issue as { title: string }).title,
        description: (issue as { body: string | null }).body ?? "",
        position: (maxResult?.position ?? 0) + 1,
        number: (maxResult?.number ?? 0) + 1,
      })
      .returning(),
  );
  if (!task) {
    return yield* new RepoOperationError({
      message: "Failed to create synced task",
    });
  }
  yield* database.query((db) =>
    db.insert(taskRepoItemLinkTable).values({
      taskId: task.id,
      repoIssueId: issue.id,
      syncEnabled: true,
    }),
  );
  return task;
});

/** Promise boundary (same signature as before the migration). */
const addSyncedTask = (input: {
  repoId: string;
  number: number;
  boardId: string;
  columnId?: string;
  organizationId: string;
}) => Effect.runPromise(addSyncedTaskEffect(input));

export const unsyncTaskFromIssueEffect = Effect.fn("repo.unsyncTaskFromIssue")(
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
        .select({ id: taskRepoItemLinkTable.id })
        .from(taskRepoItemLinkTable)
        .innerJoin(taskTable, eq(taskRepoItemLinkTable.taskId, taskTable.id))
        .innerJoin(boardTable, eq(taskTable.boardId, boardTable.id))
        .innerJoin(
          repoIssueTable,
          eq(taskRepoItemLinkTable.repoIssueId, repoIssueTable.id),
        )
        .where(
          and(
            eq(repoIssueTable.repoId, repoId),
            eq(repoIssueTable.number, number),
            eq(taskTable.id, taskId),
            eq(boardTable.organizationId, organizationId),
            eq(taskRepoItemLinkTable.syncEnabled, true),
          ),
        )
        .limit(1),
    );
    if (!link) {
      return yield* new RepoItemNotFoundError({
        message: "Synced task not found",
      });
    }
    yield* database.query((db) =>
      db
        .update(taskRepoItemLinkTable)
        .set({ syncEnabled: false, syncBrokenAt: null, syncBrokenReason: null })
        .where(eq(taskRepoItemLinkTable.id, link.id)),
    );
    return link;
  },
);

/** Promise boundary (same signature as before the migration). */
const unsyncTaskFromIssue = (input: {
  repoId: string;
  number: number;
  taskId: string;
  organizationId: string;
}) => Effect.runPromise(unsyncTaskFromIssueEffect(input));

export { addSyncedTask, unsyncTaskFromIssue };
