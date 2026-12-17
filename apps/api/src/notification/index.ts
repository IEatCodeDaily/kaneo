import { and, eq, ne } from "drizzle-orm";
import { Effect } from "effect";
import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import * as v from "valibot";
import { boardTable, notificationTable, taskTable } from "../database/schema";
import { Database } from "../database/service";
import { runRoute } from "../effect/route";
import { subscribeToEvent } from "../events";
import { notificationSchema } from "../schemas";
import { clearNotificationsEffect } from "./controllers/clear-notifications";
import { createNotificationEffect } from "./controllers/create-notification";
import { getNotificationsEffect } from "./controllers/get-notifications";
import { getUnreadNotificationCountEffect } from "./controllers/get-unread-notification-count";
import { markAllNotificationsAsReadEffect } from "./controllers/mark-all-notifications-as-read";
import { markNotificationAsReadEffect } from "./controllers/mark-notification-as-read";
import getNotificationShape from "./controllers/get-shape";
import { appendShapeDelete } from "./shape-log";
import {
  getAssignmentNotificationRecipientIds,
  getTaskNotificationContextEffect,
  getTaskNotificationRecipientIdsEffect,
} from "./task-notification-recipients";

// The Electric client validates the schema header by name on every shape
// response; the keys are camelCase — they describe the columns the rows
// actually carry (the enriched projection), not the raw DB names. Values
// travel JSON-encoded in the message bodies regardless.
const NOTIFICATION_SHAPE_SCHEMA = JSON.stringify({
  id: { type: "text" },
  userId: { type: "text" },
  title: { type: "text" },
  content: { type: "text" },
  type: { type: "text" },
  eventData: { type: "jsonb" },
  isRead: { type: "bool" },
  resourceId: { type: "text" },
  resourceType: { type: "text" },
  createdAt: { type: "timestamptz" },
  updatedAt: { type: "timestamptz" },
});

type TaskChangeNotification = {
  taskId: string;
  userId: string;
  [key: string]: unknown;
};

const notifyTaskParticipantsEffect = Effect.fn(
  "notification.notifyTaskParticipants",
)(function* (
  data: TaskChangeNotification,
  notificationType: string,
  eventData: Record<string, unknown>,
  directUserIds: Array<string | null | undefined> = [],
) {
  const context = yield* getTaskNotificationContextEffect(data.taskId);
  if (!context) return;
  const database = yield* Database;
  const actor = yield* database.query((db) =>
    db.query.userTable.findFirst({
      where: (table, { eq }) => eq(table.id, data.userId),
      columns: { name: true },
    }),
  );
  const recipients = yield* getTaskNotificationRecipientIdsEffect({
    taskId: data.taskId,
    actorId: data.userId,
    directUserIds,
  });

  yield* Effect.all(
    recipients.map((userId) =>
      createNotificationEffect({
        userId,
        type: notificationType,
        eventData: {
          taskTitle: context.title,
          taskNumber: context.number,
          boardId: context.boardId,
          organizationId: context.organizationId,
          ...eventData,
          actorName: actor?.name ?? null,
        },
        resourceId: data.taskId,
        resourceType: "task",
      }),
    ),
    { concurrency: "unbounded" },
  );
});

const bulkResultSchema = v.object({
  success: v.boolean(),
  count: v.optional(v.number()),
});

const notification = new Hono<{
  Variables: {
    userId: string;
  };
}>()
  .get(
    "/",
    describeRoute({
      operationId: "listNotifications",
      tags: ["Notifications"],
      description: "Get all notifications for the current user",
      responses: {
        200: {
          description: "List of notifications",
          content: {
            "application/json": {
              schema: resolver(v.array(notificationSchema)),
            },
          },
        },
      },
    }),
    async (c) => {
      const userId = c.get("userId");
      return runRoute(
        Effect.gen(function* () {
          const notifications = yield* getNotificationsEffect(userId);
          return c.json(notifications);
        }),
      );
    },
  )
  .get(
    "/unread-count",
    describeRoute({
      operationId: "getUnreadNotificationCount",
      tags: ["Notifications"],
      description:
        "Get the complete unread notification count for the current user",
      responses: {
        200: {
          description: "Unread notification count",
          content: {
            "application/json": {
              schema: resolver(v.object({ count: v.number() })),
            },
          },
        },
      },
    }),
    async (c) => {
      const userId = c.get("userId");
      return runRoute(
        Effect.gen(function* () {
          const count = yield* getUnreadNotificationCountEffect(userId);
          return c.json({ count });
        }),
      );
    },
  )
  .get(
    "/shape",
    describeRoute({
      operationId: "streamNotificationShape",
      tags: ["Notifications"],
      description:
        "Electric-compatible shape stream of the current user's notifications: an initial snapshot from offset=-1, incremental changes after a prior electric-offset, 409 must-refetch when the offset or handle is no longer servable, long-polling while live=true",
      responses: {
        200: {
          description: "Shape log batch",
          content: {
            "application/json": {
              schema: resolver(
                v.array(
                  v.object({
                    key: v.optional(v.string()),
                    value: v.optional(v.unknown()),
                    headers: v.record(v.string(), v.unknown()),
                  }),
                ),
              ),
            },
          },
        },
      },
    }),
    async (c) => {
      const userId = c.get("userId");
      // Fail closed on multi-instance deployments (REDIS_URL): the shape log
      // is in-process, so two instances would serve divergent change
      // streams. Refuse rather than let clients sync against one instance's
      // truth.
      if (process.env.REDIS_URL) {
        return c.json(
          {
            error:
              "The notification shape log is in-process and cannot sync across instances. Run the API without REDIS_URL (single instance) for shape sync, or back the log with a shared store.",
          },
          501,
        );
      }
      const result = await getNotificationShape({
        userId,
        offset: c.req.query("offset") ?? "-1",
        // The Electric client sends the handle as a query param on resume
        // requests (searchParams.set("handle", ...)); the header is the
        // defensive fallback for other consumers.
        handle: c.req.query("handle") ?? c.req.header("electric-handle"),
        live: c.req.query("live") === "true",
        isAborted: () => c.req.raw.signal.aborted,
      });
      // Set on the returned Response, not via c.header(): the global CORS
      // middleware initialized the context response before this handler, and
      // c.header() + c.json() here rebuilt the response without the
      // Access-Control-Expose-Headers the Electric client depends on.
      const response = c.json(result.messages, result.status);
      // The 409 also carries the handle: the client reads the CURRENT handle
      // off the must-refetch and resumes against this process instead of
      // looping on its stale one.
      response.headers.set("electric-handle", result.handle);
      if (result.status === 200) {
        response.headers.set("electric-offset", result.offset);
        // The Electric client requires electric-cursor on every live=true 200
        // (MissingHeadersError otherwise) and echoes it back on later polls.
        // The offset is an opaque cursor for this purpose.
        response.headers.set("electric-cursor", result.offset);
      }
      response.headers.set("electric-schema", NOTIFICATION_SHAPE_SCHEMA);
      return response;
    },
  )
  .post(
    "/",
    describeRoute({
      operationId: "createNotification",
      tags: ["Notifications"],
      description: "Create a new notification for a user",
      responses: {
        200: {
          description: "Notification created successfully",
          content: {
            "application/json": { schema: resolver(notificationSchema) },
          },
        },
      },
    }),
    validator(
      "json",
      v.object({
        title: v.optional(v.nullable(v.string())),
        message: v.optional(v.nullable(v.string())),
        type: v.string(),
        eventData: v.optional(v.nullable(v.record(v.string(), v.unknown()))),
        relatedEntityId: v.optional(v.string()),
        relatedEntityType: v.optional(v.string()),
      }),
    ),
    async (c) => {
      const {
        title,
        message,
        type,
        eventData,
        relatedEntityId,
        relatedEntityType,
      } = c.req.valid("json");
      const userId = c.get("userId");
      return runRoute(
        Effect.gen(function* () {
          const notification = yield* createNotificationEffect({
            userId,
            title,
            content: message,
            type,
            eventData,
            resourceId: relatedEntityId,
            resourceType: relatedEntityType,
          });
          return c.json(notification);
        }),
      );
    },
  )
  .patch(
    "/:id/read",
    describeRoute({
      operationId: "markNotificationAsRead",
      tags: ["Notifications"],
      description: "Mark a specific notification as read",
      responses: {
        200: {
          description: "Notification marked as read",
          content: {
            "application/json": { schema: resolver(notificationSchema) },
          },
        },
      },
    }),
    validator("param", v.object({ id: v.string() })),
    async (c) => {
      const { id } = c.req.valid("param");
      const userId = c.get("userId");
      return runRoute(
        Effect.gen(function* () {
          const notification = yield* markNotificationAsReadEffect(id, userId);
          return c.json(notification);
        }),
      );
    },
  )
  .patch(
    "/:id/unread",
    validator("param", v.object({ id: v.string() })),
    async (c) =>
      runRoute(
        Effect.gen(function* () {
          const notification = yield* markNotificationAsReadEffect(
            c.req.valid("param").id,
            c.get("userId"),
            false,
          );
          return c.json(notification);
        }),
      ),
  )
  .patch(
    "/read-all",
    describeRoute({
      operationId: "markAllNotificationsAsRead",
      tags: ["Notifications"],
      description: "Mark all notifications as read for the current user",
      responses: {
        200: {
          description: "All notifications marked as read",
          content: {
            "application/json": { schema: resolver(bulkResultSchema) },
          },
        },
      },
    }),
    async (c) => {
      const userId = c.get("userId");
      return runRoute(
        Effect.gen(function* () {
          const result = yield* markAllNotificationsAsReadEffect(userId);
          return c.json(result);
        }),
      );
    },
  )
  .delete(
    "/clear-all",
    describeRoute({
      operationId: "clearAllNotifications",
      tags: ["Notifications"],
      description: "Clear all notifications for the current user",
      responses: {
        200: {
          description: "All notifications cleared",
          content: {
            "application/json": { schema: resolver(bulkResultSchema) },
          },
        },
      },
    }),
    async (c) => {
      const userId = c.get("userId");
      return runRoute(
        Effect.gen(function* () {
          const result = yield* clearNotificationsEffect(userId);
          return c.json(result);
        }),
      );
    },
  )
  .delete(
    "/:id",
    describeRoute({
      operationId: "deleteNotification",
      tags: ["Notifications"],
      description: "Delete a single notification for the current user",
      responses: {
        200: {
          description: "Notification deleted",
          content: {
            "application/json": {
              schema: v.object({ success: v.boolean() }),
            },
          },
        },
      },
    }),
    validator("param", v.object({ id: v.string() })),
    async (c) => {
      const userId = c.get("userId");
      const { id } = c.req.valid("param");
      return runRoute(
        Effect.gen(function* () {
          const database = yield* Database;
          // Delete and capture the ids in ONE statement, so the shape log
          // never misses rows deleted in a concurrent window.
          const deleted = yield* database.query((db) =>
            db
              .delete(notificationTable)
              .where(
                and(
                  eq(notificationTable.id, id),
                  eq(notificationTable.userId, userId),
                  ne(notificationTable.type, "task_flag_raised"),
                ),
              )
              .returning({ id: notificationTable.id }),
          );
          for (const row of deleted) {
            appendShapeDelete({ userId, id: row.id });
          }
          return c.json({ success: true });
        }),
      );
    },
  );

subscribeToEvent<{
  taskId: string;
  userId: string;
  currentUserId?: string;
  title: string;
  boardId: string;
}>("task.created", (data) =>
  Effect.runPromise(
    Effect.gen(function* () {
      if (data.userId && data.userId !== data.currentUserId) {
        const database = yield* Database;
        const [board] = yield* database.query((db) =>
          db
            .select({ organizationId: boardTable.organizationId })
            .from(boardTable)
            .where(eq(boardTable.id, data.boardId))
            .limit(1),
        );

        yield* createNotificationEffect({
          userId: data.userId,
          type: "task_created",
          eventData: {
            taskTitle: data.title,
            boardId: data.boardId,
            organizationId: board?.organizationId ?? null,
          },
          resourceId: data.taskId,
          resourceType: "task",
        });
      }
    }),
  ),
);

subscribeToEvent<{
  organizationId: string;
  organizationName: string;
  ownerEmail: string;
  ownerId?: string;
}>("organization.created", (data) =>
  Effect.runPromise(
    Effect.gen(function* () {
      if (data.ownerId) {
        yield* createNotificationEffect({
          userId: data.ownerId,
          type: "organization_created",
          eventData: {
            organizationName: data.organizationName,
          },
          resourceId: data.organizationId,
          resourceType: "organization",
        });
      }
    }),
  ),
);

subscribeToEvent<{
  taskId: string;
  userId: string;
  oldStatus: string;
  newStatus: string;
  title: string;
  assigneeId?: string;
}>("task.status_changed", (data) =>
  Effect.runPromise(
    notifyTaskParticipantsEffect(
      data,
      "task_status_changed",
      { oldStatus: data.oldStatus, newStatus: data.newStatus },
      [data.assigneeId],
    ),
  ),
);

subscribeToEvent<{
  taskId: string;
  userId: string;
  oldAssignee: string | null;
  newAssignee: string;
  newAssigneeId: string;
  title: string;
}>("task.assignee_changed", (data) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const context = yield* getTaskNotificationContextEffect(data.taskId);
      if (!context) return;

      const database = yield* Database;
      const actor = yield* database.query((db) =>
        db.query.userTable.findFirst({
          where: (table, { eq }) => eq(table.id, data.userId),
          columns: { name: true },
        }),
      );
      const recipients = getAssignmentNotificationRecipientIds({
        actorId: data.userId,
        newAssigneeId: data.newAssigneeId,
      });
      yield* Effect.all(
        recipients.map((userId) =>
          createNotificationEffect({
            userId,
            type: "task_assignee_changed",
            eventData: {
              taskTitle: context.title,
              taskNumber: context.number,
              boardId: context.boardId,
              organizationId: context.organizationId,
              actorName: actor?.name ?? null,
            },
            resourceId: data.taskId,
            resourceType: "task",
          }),
        ),
        { concurrency: "unbounded" },
      );
    }),
  ),
);

subscribeToEvent<TaskChangeNotification>("task.title_changed", (data) =>
  Effect.runPromise(
    notifyTaskParticipantsEffect(data, "task_title_changed", {
      oldTitle: data.oldTitle,
      newTitle: data.newTitle,
    }),
  ),
);

subscribeToEvent<TaskChangeNotification>("task.description_changed", (data) =>
  Effect.runPromise(
    notifyTaskParticipantsEffect(data, "task_description_changed", {}),
  ),
);

subscribeToEvent<TaskChangeNotification>("task.priority_changed", (data) =>
  Effect.runPromise(
    notifyTaskParticipantsEffect(data, "task_priority_changed", {
      oldPriority: data.oldPriority,
      newPriority: data.newPriority,
    }),
  ),
);

subscribeToEvent<TaskChangeNotification>("task.due_date_changed", (data) =>
  Effect.runPromise(
    notifyTaskParticipantsEffect(data, "task_due_date_changed", {
      oldDueDate: data.oldDueDate,
      newDueDate: data.newDueDate,
    }),
  ),
);

subscribeToEvent<TaskChangeNotification>("task.flag_raised", (data) =>
  Effect.runPromise(
    notifyTaskParticipantsEffect(
      data,
      "task_flag_raised",
      { flagTypeName: data.flagTypeName, note: data.note },
      [typeof data.targetUserId === "string" ? data.targetUserId : null],
    ),
  ),
);

subscribeToEvent<TaskChangeNotification>("task.flag_resolved", (data) =>
  Effect.runPromise(
    notifyTaskParticipantsEffect(data, "task_flag_resolved", {
      flagTypeName: data.flagTypeName,
      resolveNote: data.resolveNote,
    }),
  ),
);

subscribeToEvent<TaskChangeNotification>("task.unassigned", (data) =>
  Effect.runPromise(notifyTaskParticipantsEffect(data, "task_unassigned", {})),
);

subscribeToEvent<TaskChangeNotification>("task.moved", (data) =>
  Effect.runPromise(
    notifyTaskParticipantsEffect(data, "task_moved", {
      fromBoardName: data.fromBoardName ?? data.fromProjectName,
      toBoardName: data.toBoardName ?? data.toProjectName,
    }),
  ),
);

for (const eventName of [
  "task.label_assigned",
  "task.label_unassigned",
] as const) {
  subscribeToEvent<TaskChangeNotification>(eventName, (data) =>
    Effect.runPromise(
      notifyTaskParticipantsEffect(
        data,
        eventName === "task.label_assigned"
          ? "task_label_assigned"
          : "task_label_unassigned",
        {},
      ),
    ),
  );
}

subscribeToEvent<{
  timeEntryId: string;
  taskId: string;
  userId: string;
  taskOwnerId?: string;
  taskTitle?: string;
}>("time-entry.created", (data) =>
  Effect.runPromise(
    Effect.gen(function* () {
      if (data.taskOwnerId && data.taskOwnerId !== data.userId) {
        const database = yield* Database;
        const [task] = yield* database.query((db) =>
          db
            .select({ boardId: taskTable.boardId })
            .from(taskTable)
            .where(eq(taskTable.id, data.taskId))
            .limit(1),
        );

        const [board] = task
          ? yield* database.query((db) =>
              db
                .select({ organizationId: boardTable.organizationId })
                .from(boardTable)
                .where(eq(boardTable.id, task.boardId))
                .limit(1),
            )
          : [];

        yield* createNotificationEffect({
          userId: data.taskOwnerId,
          type: "time_entry_created",
          eventData: {
            taskTitle: data.taskTitle ?? null,
            boardId: task?.boardId ?? null,
            organizationId: board?.organizationId ?? null,
          },
          resourceId: data.taskId,
          resourceType: "task",
        });
      }
    }),
  ),
);

export default notification;
