import { and, count, eq, ne } from "drizzle-orm";
import { Effect } from "effect";
import { notificationTable } from "../../database/schema";
import { Database } from "../../database/service";

export const getUnreadNotificationCountEffect = Effect.fn(
  "notification.unreadCount",
)(function* (userId: string) {
  const database = yield* Database;
  const [result] = yield* database.query((db) =>
    db
      .select({ count: count() })
      .from(notificationTable)
      .where(
        and(
          eq(notificationTable.userId, userId),
          eq(notificationTable.isRead, false),
          ne(notificationTable.type, "task_flag_raised"),
        ),
      ),
  );

  return Number(result?.count ?? 0);
});

/** Promise boundary for unmigrated callers (same signature as before). */
const getUnreadNotificationCount = (userId: string) =>
  Effect.runPromise(getUnreadNotificationCountEffect(userId));

export default getUnreadNotificationCount;
