import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { boardTable, taskTable } from "../database/schema";
import { Database } from "../database/service";
import { subscribeToEvent } from "../events";
import { createNotificationEffect } from "./controllers/create-notification";
import {
  getAssignmentNotificationRecipientIds,
  getTaskNotificationContextEffect,
  getTaskNotificationRecipientIdsEffect,
} from "./task-notification-recipients";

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

subscribeToEvent<{
  taskId: string;
  userId: string;
  currentUserId?: string;
  title: string;
  boardId: string;
  /** An import gave it to the board's default: no message for each ticket. */
  importedToDefault?: boolean;
}>("task.created", (data) =>
  Effect.runPromise(
    Effect.gen(function* () {
      if (
        data.userId &&
        data.userId !== data.currentUserId &&
        !data.importedToDefault
      ) {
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
