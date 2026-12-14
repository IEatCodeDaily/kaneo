import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { TaskNotFoundError, TaskOperationError } from "../errors";

export const updateTaskPriorityEffect = Effect.fn("task.updateTaskPriority")(
  function* ({
    id,
    priority,
    currentUserId,
  }: {
    id: string;
    priority: string;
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

    const [updatedTask] = yield* database.query((db) =>
      db
        .update(taskTable)
        .set({ priority })
        .where(eq(taskTable.id, id))
        .returning(),
    );

    if (!updatedTask) {
      return yield* new TaskOperationError({
        message: "Failed to update task priority",
      });
    }

    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("task.priority_changed", {
          taskId: updatedTask.id,
          boardId: updatedTask.boardId,
          userId: currentUserId,
          oldPriority: existingTask.priority,
          newPriority: priority,
          title: updatedTask.title,
          type: "priority_changed",
        }),
      ),
    );

    return updatedTask;
  },
);

/** Promise boundary (same signature as before the migration). */
const updateTaskPriority = (input: {
  id: string;
  priority: string;
  currentUserId: string;
}) => Effect.runPromise(updateTaskPriorityEffect(input));

export default updateTaskPriority;
