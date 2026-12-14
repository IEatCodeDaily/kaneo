import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { columnTable, taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { publishProjectTicketUpdates } from "../../project/publish-project-ticket-updates";
import { TaskNotFoundError, TaskOperationError } from "../errors";
import { sealDescriptionHistory } from "../utils/description-history";
import {
  assertValidTaskStatusEffect,
  isStatusClosedEffect,
} from "../validate-task-fields";

export const updateTaskStatusEffect = Effect.fn("task.updateTaskStatus")(
  function* ({
    id,
    status,
    currentUserId,
  }: {
    id: string;
    status: string;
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

    yield* assertValidTaskStatusEffect(status, existingTask.boardId);

    const column = yield* database.query((db) =>
      db.query.columnTable.findFirst({
        where: and(
          eq(columnTable.boardId, existingTask.boardId),
          eq(columnTable.slug, status),
        ),
      }),
    );

    // Closing the task ends the compression window, so the newest revision is
    // sealed and a later edit starts a fresh history entry.
    // Closed = the status row's is_final, so custom closed statuses seal too.
    const oldStatusClosed = yield* isStatusClosedEffect(
      existingTask.boardId,
      existingTask.status,
    );
    const shouldSeal = (column?.isFinal ?? false) && !oldStatusClosed;

    const [updatedTask] = yield* database.query((db) =>
      db
        .update(taskTable)
        .set({
          status,
          columnId: column?.id ?? null,
          ...(shouldSeal
            ? {
                descriptionHistory: sealDescriptionHistory(
                  existingTask.descriptionHistory,
                  currentUserId,
                ),
              }
            : {}),
        })
        .where(eq(taskTable.id, id))
        .returning(),
    );

    if (!updatedTask) {
      return yield* new TaskOperationError({
        message: "Failed to update task status",
      });
    }

    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("task.status_changed", {
          taskId: updatedTask.id,
          boardId: updatedTask.boardId,
          userId: currentUserId,
          oldStatus: existingTask.status,
          newStatus: status,
          title: updatedTask.title,
          assigneeId: updatedTask.userId,
          type: "status_changed",
        }),
      ),
    );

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
const updateTaskStatus = (input: {
  id: string;
  status: string;
  currentUserId: string;
}) => Effect.runPromise(updateTaskStatusEffect(input));

export default updateTaskStatus;
