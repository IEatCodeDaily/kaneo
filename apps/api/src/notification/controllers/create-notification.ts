import { createId } from "@paralleldrive/cuid2";
import { Effect } from "effect";
import { notificationTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { deliverNotification } from "../../notification-preferences/delivery";
import { appendShapeChange } from "../shape-log";

export const createNotificationEffect = Effect.fn("notification.create")(
  function* ({
    userId,
    title,
    content,
    type,
    eventData,
    resourceId,
    resourceType,
  }: {
    userId: string;
    title?: string | null;
    content?: string | null;
    type?: string;
    eventData?: Record<string, unknown> | null;
    resourceId?: string;
    resourceType?: string;
  }) {
    const database = yield* Database;
    const taskChangeTypes = new Set([
      "task_status_changed",
      "task_title_changed",
      "task_description_changed",
      "task_priority_changed",
      "task_due_date_changed",
      "task_flag_raised",
      "task_flag_resolved",
      "task_unassigned",
      "task_moved",
      "task_label_assigned",
      "task_label_unassigned",
    ]);
    const preferenceKey =
      type === "task_assignee_changed" || type === "task_created"
        ? "taskAssignmentEnabled"
        : type === "task_comment" || type === "task_mention"
          ? "taskCommentEnabled"
          : taskChangeTypes.has(type ?? "")
            ? "taskStatusChangeEnabled"
            : type === "due_date_reminder" || type === "task_overdue"
              ? "dueDateReminderEnabled"
              : null;

    if (preferenceKey) {
      const preference = yield* database.query((db) =>
        db.query.userNotificationPreferenceTable.findFirst({
          where: (table, { eq }) => eq(table.userId, userId),
        }),
      );

      if (preference?.[preferenceKey] === false) {
        return null;
      }
    }

    const [notification] = yield* database.query((db) =>
      db
        .insert(notificationTable)
        .values({
          id: createId(),
          userId,
          title: title ?? null,
          content: content ?? null,
          type: type || "info",
          eventData: eventData ?? null,
          resourceId: resourceId || null,
          resourceType: resourceType || null,
        })
        .returning(),
    );

    if (notification) {
      appendShapeChange({ userId, op: "insert", id: notification.id });
      yield* Effect.promise(() =>
        Promise.resolve(
          publishEvent("notification.created", {
            notificationId: notification.id,
            userId,
          }),
        ),
      );
      void deliverNotification(notification.id).catch((error) => {
        console.error("Failed to deliver notification", {
          notificationId: notification.id,
          error,
        });
      });
    }

    return notification;
  },
);

/** Promise boundary for unmigrated callers (same signature as before). */
const createNotification = (input: {
  userId: string;
  title?: string | null;
  content?: string | null;
  type?: string;
  eventData?: Record<string, unknown> | null;
  resourceId?: string;
  resourceType?: string;
}) => Effect.runPromise(createNotificationEffect(input));

export default createNotification;
