import { and, eq, ne } from "drizzle-orm";
import { Effect } from "effect";
import { notificationTable } from "../../database/schema";
import { Database } from "../../database/service";

export const clearNotificationsEffect = Effect.fn("notification.clear")(
  function* (userId: string) {
    const database = yield* Database;
    yield* database.query((db) =>
      db
        .delete(notificationTable)
        .where(
          and(
            eq(notificationTable.userId, userId),
            ne(notificationTable.type, "task_flag_raised"),
          ),
        ),
    );

    return { success: true };
  },
);

/** Promise boundary for unmigrated callers (same signature as before). */
const clearNotifications = (userId: string) =>
  Effect.runPromise(clearNotificationsEffect(userId));

export default clearNotifications;
