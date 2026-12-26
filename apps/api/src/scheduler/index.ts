import { Cron, Effect, Fiber, Result, Schedule } from "effect";
import { checkBoardWebhookRemindersEffect } from "./board-webhook-reminders";
import { checkDueDateRemindersEffect } from "./due-date-reminders";
import { purgeExpiredTrashedTasksEffect } from "./purge-trashed-tasks";
import { syncStaleReposEffect } from "./sync-stale-repos";
import { checkUnassignedTicketsEffect } from "./unassigned-tickets";

const jobs: Fiber.Fiber<unknown, Cron.CronParseError>[] = [];
const running = new Set<Promise<void>>();

export function scheduleJob(
  pattern: string,
  name: string,
  program: Effect.Effect<void, unknown>,
): void {
  const cron = Cron.parse(pattern);
  if (Result.isFailure(cron)) throw cron.failure;

  // Wait for the next wall-clock tick after each run; never overlap writes.
  // The program detaches into a JS promise per tick, so fiber interruption
  // stops recurrence without cancelling in-flight job I/O (shutdown awaits
  // the `running` set instead).
  const tick = Effect.promise(() => {
    const pending = Promise.resolve()
      .then(() => Effect.runPromise(program))
      .catch((error) => console.error(`[Scheduler] ${name} failed`, error))
      .finally(() => {
        running.delete(pending);
      });
    running.add(pending);
    return pending;
  });
  jobs.push(Effect.runFork(Effect.schedule(tick, Schedule.cron(cron.success))));
}

export function initializeScheduler(): void {
  scheduleJob(
    "*/5 * * * *",
    "due-date-reminders",
    checkDueDateRemindersEffect(),
  );
  scheduleJob(
    "*/5 * * * *",
    "board-webhook-reminders",
    checkBoardWebhookRemindersEffect(),
  );
  scheduleJob(
    "*/5 * * * *",
    "unassigned-tickets",
    checkUnassignedTicketsEffect(),
  );
  scheduleJob("*/15 * * * *", "stale-repo-resync", syncStaleReposEffect());
  scheduleJob("0 * * * *", "trash-purge", purgeExpiredTrashedTasksEffect());
  console.log(
    "⏰ Scheduler started (due date + board webhook reminders and unassigned tickets every 5m, stale repo resync every 15m, trash purge hourly)",
  );
}

export async function shutdownScheduler(): Promise<void> {
  await Effect.runPromise(Fiber.interruptAll(jobs.splice(0)));
  // Interruption stops recurrence, not the already-started JS promises.
  await Promise.all(running);
}
