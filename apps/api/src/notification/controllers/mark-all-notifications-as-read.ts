import { and, eq, ne } from "drizzle-orm";
import db from "../../database";
import { notificationTable } from "../../database/schema";
import { appendShapeChange } from "../shape-log";

async function markAllNotificationsAsRead(userId: string) {
  const updated = await db
    .update(notificationTable)
    .set({ isRead: true })
    .where(
      and(
        eq(notificationTable.userId, userId),
        ne(notificationTable.type, "task_flag_raised"),
      ),
    )
    .returning({ id: notificationTable.id, userId: notificationTable.userId });

  for (const row of updated) {
    appendShapeChange({ userId: row.userId, op: "update", id: row.id });
  }

  return { success: true };
}

export default markAllNotificationsAsRead;
