import { and, between, eq, isNotNull, isNull, or } from "drizzle-orm";
import { Effect } from "effect";
import {
  columnTable,
  integrationTable,
  taskReminderSentTable,
  taskTable,
} from "../database/schema";
import { Database } from "../database/service";
import {
  type GenericWebhookConfig,
  normalizeGenericWebhookConfig,
} from "../plugins/generic-webhook/config";
import { sendDueDateReminder } from "../plugins/generic-webhook/events";
import { REMINDER_WINDOW_MINUTES } from "./reminder-timing";

const MINUTE_MS = 60 * 1000;

const processIntegrationEffect = Effect.fn("scheduler.boardWebhookIntegration")(
  function* (
    integration: { id: string; boardId: string; config: string },
    now: Date,
  ) {
    const database = yield* Database;
    const config = yield* Effect.try({
      try: () =>
        normalizeGenericWebhookConfig(
          JSON.parse(integration.config) as GenericWebhookConfig,
        ),
      catch: (error) => error,
    });
    if (!config.events?.dueDateReminder) return;

    const leadTimeMinutes = config.dueDateReminderLeadTimeMinutes ?? 1440;
    const windowEnd = new Date(now.getTime() + leadTimeMinutes * MINUTE_MS);
    const windowStart = new Date(
      windowEnd.getTime() - REMINDER_WINDOW_MINUTES * MINUTE_MS,
    );
    const reminderType = `generic_webhook:${integration.id}`;
    const tasks = yield* database.query((db) =>
      db
        .select({ id: taskTable.id, dueDate: taskTable.dueDate })
        .from(taskTable)
        .leftJoin(columnTable, eq(taskTable.columnId, columnTable.id))
        .leftJoin(
          taskReminderSentTable,
          and(
            eq(taskReminderSentTable.taskId, taskTable.id),
            eq(taskReminderSentTable.reminderType, reminderType),
          ),
        )
        .where(
          and(
            eq(taskTable.boardId, integration.boardId),
            isNotNull(taskTable.dueDate),
            between(taskTable.dueDate, windowStart, windowEnd),
            isNull(taskReminderSentTable.id),
            or(isNull(columnTable.isFinal), eq(columnTable.isFinal, false)),
          ),
        ),
    );

    for (const task of tasks) {
      if (!task.dueDate) continue;

      const [sentRecord] = yield* database.query((db) =>
        db
          .insert(taskReminderSentTable)
          .values({ taskId: task.id, reminderType })
          .onConflictDoNothing({
            target: [
              taskReminderSentTable.taskId,
              taskReminderSentTable.reminderType,
            ],
          })
          .returning({ id: taskReminderSentTable.id }),
      );
      if (!sentRecord) continue;

      const delivered = yield* Effect.tryPromise({
        try: () =>
          sendDueDateReminder(
            config,
            task.id,
            integration.boardId,
            leadTimeMinutes,
            task.dueDate as Date,
          ),
        catch: (cause) => cause,
      });

      if (!delivered) {
        yield* database.query((db) =>
          db
            .delete(taskReminderSentTable)
            .where(eq(taskReminderSentTable.id, sentRecord.id)),
        );
      }
    }
  },
);

export const checkBoardWebhookRemindersEffect = Effect.fn(
  "scheduler.boardWebhookReminders",
)(function* () {
  const database = yield* Database;
  const now = new Date();
  const integrations = yield* database.query((db) =>
    db
      .select({
        id: integrationTable.id,
        boardId: integrationTable.boardId,
        config: integrationTable.config,
      })
      .from(integrationTable)
      .where(
        and(
          eq(integrationTable.type, "generic-webhook"),
          eq(integrationTable.isActive, true),
        ),
      ),
  );

  for (const integration of integrations) {
    yield* processIntegrationEffect(integration, now).pipe(
      Effect.catch((error) => {
        console.error("Failed to process board webhook reminder", {
          integrationId: integration.id,
          boardId: integration.boardId,
          error,
        });
        return Effect.void;
      }),
    );
  }
});

/** Promise boundary for unmigrated callers (same signature as before). */
export const checkBoardWebhookReminders = (): Promise<void> =>
  Effect.runPromise(checkBoardWebhookRemindersEffect());
