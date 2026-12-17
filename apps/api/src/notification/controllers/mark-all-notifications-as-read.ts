import { and, eq, ne } from "drizzle-orm";
import { Effect } from "effect";
import { notificationTable } from "../../database/schema";
import { Database } from "../../database/service";
import { appendShapeChange } from "../shape-log";

export const markAllNotificationsAsReadEffect = Effect.fn(
  "notification.markAllAsRead",
)(function* (userId: string) {
  const database = yield* Database;
  // Only rows that actually flip are updated and logged: re-logging
  // already-read rows is pure log noise every other tab must chew through.
  const updated = yield* database.query((db) =>
    db
      .update(notificationTable)
      .set({ isRead: true })
      .where(
        and(
          eq(notificationTable.userId, userId),
          eq(notificationTable.isRead, false),
          ne(notificationTable.type, "task_flag_raised"),
        ),
      )
      .returning({
        id: notificationTable.id,
        userId: notificationTable.userId,
      }),
  );

  for (const row of updated) {
    appendShapeChange({ userId: row.userId, op: "update", id: row.id });
  }

  return { success: true };
});

/** Promise boundary for unmigrated callers (same signature as before). */
const markAllNotificationsAsRead = (userId: string) =>
  Effect.runPromise(markAllNotificationsAsReadEffect(userId));

export default markAllNotificationsAsRead;
