import { Effect, Result } from "effect";
import { purgeTrashedTasksEffect } from "../task/controllers/purge-trashed-tasks";

/**
 * Periodic hard-purge of soft-deleted tasks that have exceeded the
 * organization's trash_retention_days (default 30). Prevents the slow
 * accumulation of trashed test/stale tickets that bloat DB size and
 * board queries.
 */
export const purgeExpiredTrashedTasksEffect = Effect.fn(
  "scheduler.purgeTrashed",
)(function* () {
  const result = yield* Effect.result(purgeTrashedTasksEffect());

  if (Result.isFailure(result)) {
    console.error("Failed to purge expired trashed tasks", {
      error: result.failure,
    });
    return;
  }

  if (result.success.purgedCount > 0) {
    console.info(
      `🗑️  Purged ${result.success.purgedCount} expired trashed tasks`,
    );
  }
});

/** Promise boundary for unmigrated callers (same signature as before). */
export const purgeExpiredTrashedTasks = (): Promise<void> =>
  Effect.runPromise(purgeExpiredTrashedTasksEffect());
