import { createId } from "@paralleldrive/cuid2";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { taskTable, timeEntryTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { TimeEntryOperationError } from "../errors";

export const createTimeEntryEffect = Effect.fn("timeEntry.create")(function* ({
  taskId,
  userId,
  description,
  startTime,
  endTime,
  duration,
}: {
  taskId: string;
  userId: string;
  description?: string;
  startTime: Date;
  endTime?: Date;
  duration?: number;
}) {
  const database = yield* Database;
  const [createdTimeEntry] = yield* database.query((db) =>
    db
      .insert(timeEntryTable)
      .values({
        id: createId(),
        taskId,
        userId,
        description: description || "",
        startTime,
        endTime: endTime || null,
        duration: duration || 0,
      })
      .returning(),
  );

  if (!createdTimeEntry) {
    return yield* new TimeEntryOperationError({
      message: "Failed to create time entry",
    });
  }

  const [task] = yield* database.query((db) =>
    db
      .select({ userId: taskTable.userId, title: taskTable.title })
      .from(taskTable)
      .where(eq(taskTable.id, taskId)),
  );

  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("time-entry.created", {
        timeEntryId: createdTimeEntry.id,
        taskId: createdTimeEntry.taskId,
        userId,
        type: "create",
        content: "started time tracking",
        taskOwnerId: task?.userId,
        taskTitle: task?.title,
      }),
    ),
  );

  return createdTimeEntry;
});

/** Promise boundary for unmigrated callers (same signature as before). */
const createTimeEntry = (input: {
  taskId: string;
  userId: string;
  description?: string;
  startTime: Date;
  endTime?: Date;
  duration?: number;
}) => Effect.runPromise(createTimeEntryEffect(input));

export default createTimeEntry;
