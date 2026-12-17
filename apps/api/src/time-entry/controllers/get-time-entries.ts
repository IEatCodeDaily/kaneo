import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { timeEntryTable, userTable } from "../../database/schema";
import { Database } from "../../database/service";

export const getTimeEntriesByTaskIdEffect = Effect.fn("timeEntry.list")(
  function* (taskId: string) {
    const database = yield* Database;
    const timeEntries = yield* database.query((db) =>
      db
        .select({
          id: timeEntryTable.id,
          taskId: timeEntryTable.taskId,
          userId: timeEntryTable.userId,
          userName: userTable.name,
          description: timeEntryTable.description,
          startTime: timeEntryTable.startTime,
          endTime: timeEntryTable.endTime,
          duration: timeEntryTable.duration,
          createdAt: timeEntryTable.createdAt,
          updatedAt: timeEntryTable.updatedAt,
        })
        .from(timeEntryTable)
        .leftJoin(userTable, eq(timeEntryTable.userId, userTable.id))
        .where(eq(timeEntryTable.taskId, taskId))
        .orderBy(timeEntryTable.startTime),
    );

    return timeEntries;
  },
);

/** Promise boundary for unmigrated callers (same signature as before). */
const getTimeEntriesByTaskId = (taskId: string) =>
  Effect.runPromise(getTimeEntriesByTaskIdEffect(taskId));

export default getTimeEntriesByTaskId;
