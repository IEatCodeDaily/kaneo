import { Data, Effect } from "effect";

const LOCAL_FALLBACK_CONNECTION_STRING = "postgresql://localhost:5432/kaneo";

type DatabaseConfigSource = "DATABASE_URL" | "POSTGRES_ENV" | "LOCAL_FALLBACK";

export type ResolvedDatabaseConfig = {
  connectionString: string;
  source: DatabaseConfigSource;
  host: string;
  port: number;
  database: string;
  username: string;
  logConfig: {
    source: DatabaseConfigSource;
    host: string;
    port: number;
    database: string;
    username: string;
  };
};

export class DatabaseConfigError extends Data.TaggedError(
  "DatabaseConfigError",
)<{
  readonly message: string;
}> {
  static status = 500;
}

function getDerivationSignal(): boolean {
  return Boolean(
    process.env.POSTGRES_PASSWORD ||
      process.env.POSTGRES_HOST ||
      process.env.POSTGRES_PORT,
  );
}

function toResolvedConfig(
  connectionString: string,
  source: DatabaseConfigSource,
): ResolvedDatabaseConfig {
  const url = new URL(connectionString);

  const logConfig = {
    source,
    host: url.hostname,
    port: Number(url.port || 5432),
    database: url.pathname.replace(/^\//, ""),
    username: decodeURIComponent(url.username),
  };

  return {
    connectionString,
    ...logConfig,
    logConfig,
  };
}

/** Effect face: env resolution with a typed failure for invalid config. */
export const resolveDatabaseConfigEffect: Effect.Effect<
  ResolvedDatabaseConfig,
  DatabaseConfigError
> = Effect.gen(function* () {
  if (process.env.DATABASE_URL) {
    return toResolvedConfig(process.env.DATABASE_URL, "DATABASE_URL");
  }

  if (getDerivationSignal()) {
    if (!process.env.POSTGRES_PASSWORD) {
      return yield* new DatabaseConfigError({
        message:
          "POSTGRES_PASSWORD must be set when deriving DATABASE_URL from POSTGRES_* variables",
      });
    }

    const username = process.env.POSTGRES_USER || "kaneo";
    const password = encodeURIComponent(process.env.POSTGRES_PASSWORD);
    const host = process.env.POSTGRES_HOST || "postgres";
    const port = process.env.POSTGRES_PORT || "5432";
    const database = process.env.POSTGRES_DB || "kaneo";

    return toResolvedConfig(
      `postgresql://${encodeURIComponent(username)}:${password}@${host}:${port}/${database}`,
      "POSTGRES_ENV",
    );
  }

  return toResolvedConfig(LOCAL_FALLBACK_CONNECTION_STRING, "LOCAL_FALLBACK");
});

/**
 * Synchronous boundary for legacy callers (pool construction). Throws the
 * tagged `DatabaseConfigError` on invalid config — same message as before.
 */
export function resolveDatabaseConfig(): ResolvedDatabaseConfig {
  return Effect.runSync(resolveDatabaseConfigEffect);
}

export function resolveDatabaseConnectionString(): string {
  return resolveDatabaseConfig().connectionString;
}
