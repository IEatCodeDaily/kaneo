import { Cron, Effect, Fiber, Result, Schedule } from "effect";
import { checkBoardWebhookReminders } from "./board-webhook-reminders";
import { checkDueDateReminders } from "./due-date-reminders";
import { purgeExpiredTrashedTasks } from "./purge-trashed-tasks";
import { syncStaleRepos } from "./sync-stale-repos";

const jobs: Fiber.Fiber<unknown, Cron.CronParseError>[] = [];
const running = new Set<Promise<void>>();

export function scheduleJob(
  pattern: string,
  name: string,
  run: () => Promise<void>,
): void {
  const cron = Cron.parse(pattern);
  if (Result.isFailure(cron)) throw cron.failure;

  // Wait for the next wall-clock tick after each run; never overlap writes.
  const tick = Effect.promise(() => {
    const pending = Promise.resolve()
      .then(run)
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
  scheduleJob("*/5 * * * *", "due-date-reminders", checkDueDateReminders);
  scheduleJob(
    "*/5 * * * *",
    "board-webhook-reminders",
    checkBoardWebhookReminders,
  );
  scheduleJob("*/15 * * * *", "stale-repo-resync", syncStaleRepos);
  scheduleJob("0 * * * *", "trash-purge", purgeExpiredTrashedTasks);
  console.log(
    "⏰ Scheduler started (due date + board webhook reminders every 5m, stale repo resync every 15m, trash purge hourly)",
  );
}

export async function shutdownScheduler(): Promise<void> {
  await Effect.runPromise(Fiber.interruptAll(jobs.splice(0)));
  // Interruption stops recurrence, not the already-started JS promises.
  await Promise.all(running);
}
