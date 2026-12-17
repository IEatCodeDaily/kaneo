import { and, eq, ne } from "drizzle-orm";
import db from "../../database";
import { notificationTable } from "../../database/schema";
import { appendShapeDelete } from "../shape-log";

async function clearNotifications(userId: string) {
  const doomed = await db
    .select({ id: notificationTable.id })
    .from(notificationTable)
    .where(
      and(
        eq(notificationTable.userId, userId),
        ne(notificationTable.type, "task_flag_raised"),
      ),
    );

  await db
    .delete(notificationTable)
    .where(
      and(
        eq(notificationTable.userId, userId),
        ne(notificationTable.type, "task_flag_raised"),
      ),
    );

  for (const { id } of doomed) {
    appendShapeDelete({ userId, id });
  }

  return { success: true };
}

export default clearNotifications;
