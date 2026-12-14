import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { columnTable, taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { publishProjectTicketUpdates } from "../../project/publish-project-ticket-updates";
import { deleteOrphanedAssets } from "../../storage/cleanup-assets";
import {
  TaskNotFoundError,
  TaskOperationError,
  TaskValidationError,
} from "../errors";
import { assertValidTaskStatusEffect } from "../validate-task-fields";

export const updateTaskEffect = Effect.fn("task.updateTask")(
  function* (
    id: string,
    title: string,
    status: string,
    startDate: Date | undefined,
    dueDate: Date | undefined,
    boardId: string,
    description: string,
    priority: string,
    position: number,
    userId?: string,
    currentUserId?: string,
  ) {
    const database = yield* Database;
    const [existingTask] = yield* database.query((db) =>
      db
        .select({
          id: taskTable.id,
          description: taskTable.description,
          status: taskTable.status,
          boardId: taskTable.boardId,
        })
        .from(taskTable)
        .where(eq(taskTable.id, id))
        .limit(1),
    );

    if (!existingTask) {
      return yield* new TaskNotFoundError({ message: "Task not found" });
    }

    if (boardId !== existingTask.boardId) {
      return yield* new TaskValidationError({
        message: "Use the task move endpoint to move tasks between boards",
      });
    }

    yield* assertValidTaskStatusEffect(status, boardId);

    const column = yield* database.query((db) =>
      db.query.columnTable.findFirst({
        where: and(eq(columnTable.boardId, boardId), eq(columnTable.slug, status)),
      }),
    );

    const [updatedTask] = yield* database.query((db) =>
      db
        .update(taskTable)
        .set({
          title,
          status,
          columnId: column?.id ?? null,
          startDate: startDate || null,
          dueDate: dueDate || null,
          boardId,
          description,
          priority,
          position,
          userId: userId || null,
        })
        .where(eq(taskTable.id, id))
        .returning(),
    );

    if (!updatedTask) {
      return yield* new TaskOperationError({
        message: "Failed to update task",
      });
    }

    if (existingTask.status !== status) {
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
    }

    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("task.updated", {
          taskId: updatedTask.id,
          boardId: updatedTask.boardId,
          title: updatedTask.title,
          status: updatedTask.status,
          userId: currentUserId,
        }),
      ),
    );

    yield* Effect.promise(() =>
      Promise.resolve(publishProjectTicketUpdates(updatedTask.id)),
    );

    if (existingTask.description !== description) {
      deleteOrphanedAssets(existingTask.description, description, {
        taskId: id,
      }).catch(() => {});
    }

    return updatedTask;
  },
);

/** Promise boundary (same signature as before the migration). */
const updateTask = (
  id: string,
  title: string,
  status: string,
  startDate: Date | undefined,
  dueDate: Date | undefined,
  boardId: string,
  description: string,
  priority: string,
  position: number,
  userId?: string,
  currentUserId?: string,
) =>
  Effect.runPromise(
    updateTaskEffect(
      id,
      title,
      status,
      startDate,
      dueDate,
      boardId,
      description,
      priority,
      position,
      userId,
      currentUserId,
    ),
  );

export default updateTask;
