import { eq } from "drizzle-orm";
import { Effect, Result } from "effect";
import { repoTable } from "../database/schema";
import { Database } from "../database/service";
import { syncRepo } from "../repo/services/sync-gitea-repo";

const STALE_AFTER_MINUTES = 30;

/**
 * Periodic safety net: refresh active repos whose last sync is stale (or never
 * synced). Catches missed webhook deliveries without requiring a manual trigger.
 *
 * Syncs sequentially to avoid hammering the provider rate limit.
 */
export const syncStaleReposEffect = Effect.fn("scheduler.syncStaleRepos")(
  function* () {
    const database = yield* Database;
    const cutoff = new Date(Date.now() - STALE_AFTER_MINUTES * 60 * 1000);

    const repos = yield* database.query((db) =>
      db
        .select({
          id: repoTable.id,
          name: repoTable.name,
          lastSyncedAt: repoTable.lastSyncedAt,
        })
        .from(repoTable)
        .where(eq(repoTable.isActive, true)),
    );

    let synced = 0;
    for (const repo of repos) {
      if (repo.lastSyncedAt && repo.lastSyncedAt > cutoff) continue;

      const result = yield* Effect.result(
        Effect.tryPromise({
          try: () => syncRepo(repo.id),
          catch: (cause) => cause,
        }),
      );

      if (Result.isFailure(result)) {
        const error = result.failure;
        console.error(
          `[Scheduler] Repo resync failed for ${repo.name}:`,
          error instanceof Error ? error.message : error,
        );
        continue;
      }
      synced++;
    }

    if (synced > 0) {
      console.log(`[Scheduler] Resynced ${synced} stale repo(s)`);
    }
  },
);

/** Promise boundary for unmigrated callers (same signature as before). */
export const syncStaleRepos = (): Promise<void> =>
  Effect.runPromise(syncStaleReposEffect());
