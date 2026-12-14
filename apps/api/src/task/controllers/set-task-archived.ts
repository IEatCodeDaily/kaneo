import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { publishProjectTicketUpdates } from "../../project/publish-project-ticket-updates";
import { TaskNotFoundError, TaskOperationError } from "../errors";

/**
 * #226: archive / unarchive a task.
 *
 * Archival is ORTHOGONAL to status. From the ticket correction:
 *
 *   "Archive is a separate status to hide it from all views. Archived item
 *    retains its status."
 *
 * So this only ever writes `archivedAt` and NEVER touches `status`. Unarchiving
 * therefore needs no stored "previous status" — the status was never disturbed,
 * so the task simply reappears wherever it already belonged.
 */
export const setTaskArchivedEffect = Effect.fn("task.setTaskArchived")(
  function* ({
    id,
    archived,
    currentUserId,
  }: {
    id: string;
    archived: boolean;
    currentUserId: string;
  }) {
    const database = yield* Database;
    const existingTask = yield* database.query((db) =>
      db.query.taskTable.findFirst({
        where: eq(taskTable.id, id),
      }),
    );

    if (!existingTask) {
      return yield* new TaskNotFoundError({ message: "Task not found" });
    }

    const alreadyInDesiredState =
      (existingTask.archivedAt != null) === archived;

    // Idempotent: re-archiving must not move the original archive timestamp, so
    // the backlog's ordering stays stable when a client retries.
    if (alreadyInDesiredState) {
      return existingTask;
    }

    const now = new Date();
    const [updatedTask] = yield* database.query((db) =>
      db
        .update(taskTable)
        .set(
          archived
            ? { archivedAt: now, archivedBy: currentUserId }
            : { archivedAt: null, archivedBy: null },
        )
        .where(eq(taskTable.id, id))
        .returning(),
    );

    if (!updatedTask) {
      return yield* new TaskOperationError({
        message: `Failed to ${archived ? "archive" : "unarchive"} task`,
      });
    }

    /*
      Status is unchanged, so this is deliberately NOT `task.status_changed` —
      emitting that would tell every listener the workflow state moved when it
      did not, and would corrupt the activity trail.
    */
    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("task-relation.refresh", {
          boardId: updatedTask.boardId,
          userId: currentUserId,
        }),
      ),
    );

    yield* Effect.promise(() =>
      Promise.resolve(publishProjectTicketUpdates(updatedTask.id)),
    );

    return updatedTask;
  },
);

/** Promise boundary (same signature as before the migration). */
const setTaskArchived = (input: {
  id: string;
  archived: boolean;
  currentUserId: string;
}) => Effect.runPromise(setTaskArchivedEffect(input));

export default setTaskArchived;
