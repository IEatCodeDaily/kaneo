import { and, eq, isNotNull } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import { taskTable } from "../../database/schema";
import { publishEvent } from "../../events";
import { publishProjectTicketUpdates } from "../../project/publish-project-ticket-updates";
import { TaskNotFoundError } from "../errors";

/**
 * Restores a soft-deleted task by clearing `deletedAt`/`deletedBy`.
 * Fails with 404 when the task does not exist or is not in the trash.
 */
export const restoreTaskEffect = Effect.fn("task.restoreTask")(function* (
  taskId: string,
  currentUserId: string,
) {
  const database = yield* Database;
  const [restoredTask] = yield* database.query((db) =>
    db
      .update(taskTable)
      .set({ deletedAt: null, deletedBy: null })
      .where(and(eq(taskTable.id, taskId), isNotNull(taskTable.deletedAt)))
      .returning()
      .execute(),
  );

  if (!restoredTask) {
    return yield* new TaskNotFoundError({ message: "Trashed task not found" });
  }

  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("task.restored", {
        taskId: restoredTask.id,
        boardId: restoredTask.boardId,
        userId: currentUserId,
        title: restoredTask.title,
      }),
    ),
  );

  yield* Effect.promise(() =>
    Promise.resolve(publishProjectTicketUpdates(restoredTask.id)),
  );

  return restoredTask;
});

/** Promise boundary (same signature as before the migration). */
const restoreTask = (taskId: string, currentUserId: string) =>
  Effect.runPromise(restoreTaskEffect(taskId, currentUserId));

export default restoreTask;
