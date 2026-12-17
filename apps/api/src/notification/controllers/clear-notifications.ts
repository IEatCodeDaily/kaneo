import { and, eq, ne } from "drizzle-orm";
import { Effect } from "effect";
import { notificationTable } from "../../database/schema";
import { Database } from "../../database/service";
import { appendShapeDelete } from "../shape-log";

export const clearNotificationsEffect = Effect.fn("notification.clear")(
  function* (userId: string) {
    const database = yield* Database;
    // Delete and capture the ids in ONE statement: a select-then-delete
    // window would miss rows created in between — they'd be deleted but
    // never logged, leaving other tabs holding rows the server no longer
    // has.
    const doomed = yield* database.query((db) =>
      db
        .delete(notificationTable)
        .where(
          and(
            eq(notificationTable.userId, userId),
            ne(notificationTable.type, "task_flag_raised"),
          ),
        )
        .returning({ id: notificationTable.id }),
    );

    for (const { id } of doomed) {
      appendShapeDelete({ userId, id });
    }

    return { success: true };
  },
);

/** Promise boundary for unmigrated callers (same signature as before). */
const clearNotifications = (userId: string) =>
  Effect.runPromise(clearNotificationsEffect(userId));

export default clearNotifications;
