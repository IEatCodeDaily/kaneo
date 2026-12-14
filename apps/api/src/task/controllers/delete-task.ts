import { and, eq, isNull, or } from "drizzle-orm";
import { Effect } from "effect";
import { taskRelationTable, taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { publishProjectTicketUpdates } from "../../project/publish-project-ticket-updates";
import { TaskNotFoundError } from "../errors";
import { getTaskEffect } from "./get-task";

/**
 * Soft-deletes a task: stamps `deletedAt`/`deletedBy` so the task drops out of
 * every normal read path but stays recoverable from the recycle bin until it is
 * purged (see `purge-trashed-tasks`) or permanently deleted.
 */
export const deleteTaskEffect = Effect.fn("task.deleteTask")(function* (
  taskId: string,
  currentUserId: string,
) {
  const database = yield* Database;
  const task = yield* getTaskEffect(taskId);

  const relations = yield* database.query((db) =>
    db
      .select()
      .from(taskRelationTable)
      .where(
        or(
          eq(taskRelationTable.sourceTaskId, taskId),
          eq(taskRelationTable.targetTaskId, taskId),
        ),
      )
      .execute(),
  );

  const [deletedTask] = yield* database.query((db) =>
    db
      .update(taskTable)
      .set({ deletedAt: new Date(), deletedBy: currentUserId })
      .where(and(eq(taskTable.id, taskId), isNull(taskTable.deletedAt)))
      .returning()
      .execute(),
  );

  if (!deletedTask) {
    return yield* new TaskNotFoundError({ message: "Task not found" });
  }

  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("task.deleted", {
        taskId: task.id,
        boardId: task.boardId,
        userId: currentUserId,
        title: task.title,
      }),
    ),
  );

  for (const relation of relations) {
    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("task-relation.deleted", {
          boardId: task.boardId,
          userId: currentUserId,
          taskId: taskId,
          sourceTaskId: relation.sourceTaskId,
          targetTaskId: relation.targetTaskId,
        }),
      ),
    );
  }

  yield* Effect.promise(() =>
    Promise.resolve(publishProjectTicketUpdates(taskId)),
  );

  return task;
});

/** Promise boundary (same signature as before the migration). */
const deleteTask = (taskId: string, currentUserId: string) =>
  Effect.runPromise(deleteTaskEffect(taskId, currentUserId));

export default deleteTask;
