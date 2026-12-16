import { and, eq, ne } from "drizzle-orm";
import { Effect } from "effect";
import { notificationTable } from "../../database/schema";
import { Database } from "../../database/service";

export const markAllNotificationsAsReadEffect = Effect.fn(
  "notification.markAllAsRead",
)(function* (userId: string) {
  const database = yield* Database;
  yield* database.query((db) =>
    db
      .update(notificationTable)
      .set({ isRead: true })
      .where(
        and(
          eq(notificationTable.userId, userId),
          ne(notificationTable.type, "task_flag_raised"),
        ),
      ),
  );

  return { success: true };
});

/** Promise boundary for unmigrated callers (same signature as before). */
const markAllNotificationsAsRead = (userId: string) =>
  Effect.runPromise(markAllNotificationsAsReadEffect(userId));

export default markAllNotificationsAsRead;
