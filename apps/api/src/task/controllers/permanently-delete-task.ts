import { and, eq, isNotNull } from "drizzle-orm";
import { Effect } from "effect";
import { taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { getProjectTicketMemberships } from "../../project/publish-project-ticket-updates";
import { deleteS3Keys, getTaskAssetKeys } from "../../storage/cleanup-assets";
import { TaskNotFoundError } from "../errors";

/**
 * Permanently removes a task that is already in the trash. This is a real DB
 * delete - FK cascades drop assets/labels/relations - so it is only allowed for
 * tasks whose `deletedAt` is set.
 */
export const permanentlyDeleteTaskEffect = Effect.fn(
  "task.permanentlyDeleteTask",
)(function* (taskId: string, currentUserId: string) {
  const database = yield* Database;
  const assetKeys = yield* Effect.promise(() =>
    Promise.resolve(getTaskAssetKeys(taskId)),
  );
  // Capture before the hard delete: the task FK cascades membership rows.
  const memberships = yield* Effect.promise(() =>
    Promise.resolve(getProjectTicketMemberships(taskId)),
  );

  const [deletedTask] = yield* database.query((db) =>
    db
      .delete(taskTable)
      .where(and(eq(taskTable.id, taskId), isNotNull(taskTable.deletedAt)))
      .returning()
      .execute(),
  );

  if (!deletedTask) {
    return yield* new TaskNotFoundError({ message: "Trashed task not found" });
  }

  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("task.permanently_deleted", {
        taskId: deletedTask.id,
        boardId: deletedTask.boardId,
        userId: currentUserId,
        title: deletedTask.title,
      }),
    ),
  );

  for (const membership of memberships) {
    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("project.updated", {
          organizationId: membership.organizationId,
          projectId: membership.projectId,
        }),
      ),
    );
  }

  // Fire-and-forget S3 cleanup after successful DB delete
  if (assetKeys.length > 0) {
    deleteS3Keys(assetKeys).catch(() => {});
  }

  return deletedTask;
});

/** Promise boundary (same signature as before the migration). */
const permanentlyDeleteTask = (taskId: string, currentUserId: string) =>
  Effect.runPromise(permanentlyDeleteTaskEffect(taskId, currentUserId));

export default permanentlyDeleteTask;
