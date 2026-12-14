import { and, desc, eq } from "drizzle-orm";
import { Effect } from "effect";
import { activityTable, taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { TaskNotFoundError, TaskOperationError } from "../errors";
import { decideTitleActivity } from "../title-activity-coalesce";

export const updateTaskTitleEffect = Effect.fn("task.updateTaskTitle")(
  function* ({
    id,
    title,
    currentUserId,
  }: {
    id: string;
    title: string;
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

    if (existingTask.title === title) return existingTask;

    // Audit history is not best-effort. Commit the title and its history row
    // atomically; event subscribers remain notifications/integrations only and
    // cannot make the audit trail disappear. The failure rides out as a result,
    // not a throw: a typed error raised inside the drizzle transaction callback
    // would abort the transaction and surface as a DatabaseError.
    let failed = false;
    const updatedTask = yield* database.query((db) =>
      db.transaction(async (tx) => {
        const [task] = await tx
          .update(taskTable)
          .set({ title })
          .where(eq(taskTable.id, id))
          .returning();

        if (!task) {
          failed = true;
          return null;
        }

        // #108: a rename typed over several seconds should read as one entry, not
        // one row per pause. Extend this user's most recent title change when it is
        // still inside the coalesce window.
        const [previous] = await tx
          .select({
            id: activityTable.id,
            userId: activityTable.userId,
            createdAt: activityTable.createdAt,
            eventData: activityTable.eventData,
          })
          .from(activityTable)
          .where(
            and(
              eq(activityTable.taskId, task.id),
              eq(activityTable.type, "title_changed"),
            ),
          )
          .orderBy(desc(activityTable.createdAt))
          .limit(1);

        const decision = decideTitleActivity({
          previous: previous ?? null,
          currentUserId,
          now: new Date(),
        });

        if (decision.action === "update") {
          await tx
            .update(activityTable)
            // Keep the run's original title as the starting point so the collapsed
            // entry reads "A → final", never "second-to-last → final".
            .set({
              eventData: { oldTitle: decision.oldTitle, newTitle: title },
            })
            .where(eq(activityTable.id, decision.activityId));
        } else {
          await tx.insert(activityTable).values({
            taskId: task.id,
            type: "title_changed",
            userId: currentUserId,
            content: null,
            eventData: { oldTitle: existingTask.title, newTitle: title },
          });
        }

        return task;
      }),
    );

    if (failed || !updatedTask) {
      return yield* new TaskOperationError({
        message: "Failed to update task title",
      });
    }

    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("task.title_changed", {
          taskId: updatedTask.id,
          boardId: updatedTask.boardId,
          userId: currentUserId,
          oldTitle: existingTask.title,
          newTitle: title,
          type: "title_changed",
        }),
      ),
    );

    return updatedTask;
  },
);

/** Promise boundary (same signature as before the migration). */
const updateTaskTitle = (input: {
  id: string;
  title: string;
  currentUserId: string;
}) => Effect.runPromise(updateTaskTitleEffect(input));

export default updateTaskTitle;
