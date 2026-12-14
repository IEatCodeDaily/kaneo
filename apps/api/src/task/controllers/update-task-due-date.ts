import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { taskReminderSentTable, taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { TaskNotFoundError, TaskOperationError } from "../errors";

export const updateTaskDueDateEffect = Effect.fn("task.updateTaskDueDate")(
  function* ({
    id,
    dueDate,
    currentUserId,
  }: {
    id: string;
    dueDate: Date | null;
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

    // Clear sent reminders so new due date triggers fresh notifications
    yield* database.query((db) =>
      db
        .delete(taskReminderSentTable)
        .where(eq(taskReminderSentTable.taskId, id)),
    );

    const [updatedTask] = yield* database.query((db) =>
      db
        .update(taskTable)
        .set({ dueDate: dueDate || null })
        .where(eq(taskTable.id, id))
        .returning(),
    );

    if (!updatedTask) {
      return yield* new TaskOperationError({
        message: "Failed to update task due date",
      });
    }

    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("task.due_date_changed", {
          taskId: updatedTask.id,
          boardId: updatedTask.boardId,
          userId: currentUserId,
          oldDueDate: existingTask.dueDate,
          newDueDate: dueDate,
          title: updatedTask.title,
          type: "due_date_changed",
        }),
      ),
    );

    return updatedTask;
  },
);

/** Promise boundary (same signature as before the migration). */
const updateTaskDueDate = (input: {
  id: string;
  dueDate: Date | null;
  currentUserId: string;
}) => Effect.runPromise(updateTaskDueDateEffect(input));

export default updateTaskDueDate;
