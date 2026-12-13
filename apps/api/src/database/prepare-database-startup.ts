import { Data, Effect } from "effect";
import type { ResolvedDatabaseConfig } from "./resolve-database-url";
import { resolveDatabaseConfig } from "./resolve-database-url";

export class DatabaseStartupError extends Data.TaggedError(
  "DatabaseStartupError",
)<{
  readonly message: string;
  readonly cause?: unknown;
}> {
  static status = 500;
}

type PrepareDatabaseStartupOptions = {
  resolveConfig?: () => ResolvedDatabaseConfig;
  waitForDatabase: () => Promise<void>;
  runStartupMigrations: () => Promise<void>;
  logInfo?: (message: string, ...args: unknown[]) => void;
  logError?: (message: string, ...args: unknown[]) => void;
};

/**
 * Boot sequence for the database connection: resolve config, wait for
 * readiness, run startup migrations. Each stage logs its failure (same
 * messages as before) and fails with a tagged `DatabaseStartupError`
 * carrying the original cause.
 */
export async function prepareDatabaseStartup({
  resolveConfig = resolveDatabaseConfig,
  waitForDatabase,
  runStartupMigrations,
  logInfo = console.log,
  logError = console.error,
}: PrepareDatabaseStartupOptions): Promise<void> {
  return Effect.runPromise(
    Effect.gen(function* () {
      const config = yield* Effect.try({
        try: () => resolveConfig(),
        catch: (cause) =>
          new DatabaseStartupError({
            message: "Database configuration failed during startup.",
            cause,
          }),
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            logError("❌ Database configuration failed", error.cause);
          }),
        ),
      );

      logInfo("🔄 Preparing database startup", config.logConfig);

      yield* Effect.tryPromise({
        try: () => waitForDatabase(),
        catch: (cause) =>
          new DatabaseStartupError({
            message: `Database startup failed for ${config.host}:${config.port}/${config.database} (source: ${config.source}). If you are running outside Docker Compose, use localhost or set DATABASE_URL explicitly.`,
            cause,
          }),
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            logError(
              "❌ Database readiness check failed",
              config.logConfig,
              error.cause,
            );
          }),
        ),
      );

      yield* Effect.tryPromise({
        try: () => runStartupMigrations(),
        catch: (cause) =>
          new DatabaseStartupError({
            message: `Database migrations failed for ${config.host}:${config.port}/${config.database} (source: ${config.source}).`,
            cause,
          }),
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            logError(
              "❌ Database migrations failed",
              config.logConfig,
              error.cause,
            );
          }),
        ),
      );
    }),
  );
}
