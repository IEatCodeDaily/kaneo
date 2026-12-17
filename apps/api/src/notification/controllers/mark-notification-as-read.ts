import { and, eq, ne } from "drizzle-orm";
import { Effect } from "effect";
import { notificationTable } from "../../database/schema";
import { Database } from "../../database/service";
import { NotificationNotFoundError } from "../errors";
import { appendShapeChange } from "../shape-log";

export const markNotificationAsReadEffect = Effect.fn(
  "notification.markAsRead",
)(function* (id: string, userId: string, isRead = true) {
  const database = yield* Database;
  const [notification] = yield* database.query((db) =>
    db
      .update(notificationTable)
      .set({ isRead })
      .where(
        and(
          eq(notificationTable.id, id),
          eq(notificationTable.userId, userId),
          ne(notificationTable.type, "task_flag_raised"),
        ),
      )
      .returning(),
  );

  if (!notification) {
    return yield* new NotificationNotFoundError({
      message: "Notification not found",
    });
  }

  appendShapeChange({ userId, op: "update", id: notification.id });

  return notification;
});

/** Promise boundary for unmigrated callers (same signature as before). */
const markNotificationAsRead = (id: string, userId: string, isRead = true) =>
  Effect.runPromise(markNotificationAsReadEffect(id, userId, isRead));

export default markNotificationAsRead;
