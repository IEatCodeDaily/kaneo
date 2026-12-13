import { Context, Data, Effect, Layer } from "effect";
import { type DatabaseInstance, getDatabase } from "./index";

/** The database domain's typed error. Mapped to HTTP 500 by the bridge. */
export class DatabaseError extends Data.TaggedError("DatabaseError")<{
  readonly cause: unknown;
}> {
  static status = 500;
}

/** Raised when a startup/schema migration step fails. */
export class MigrationError extends Data.TaggedError("MigrationError")<{
  readonly step: string;
  readonly cause: unknown;
}> {
  static status = 500;
}

/**
 * The Effect face of the Drizzle database (see ./README.md). Consumers hand
 * the drizzle instance a callback and get `Effect<T, DatabaseError>` back —
 * one error-mapping seam, query-builder ergonomics preserved.
 */
export type DatabaseShape = {
  query<T>(
    run: (db: DatabaseInstance) => Promise<T>,
  ): Effect.Effect<T, DatabaseError>;
};

const liveDatabase: DatabaseShape = {
  query: (run) =>
    Effect.tryPromise({
      try: () => run(getDatabase()),
      catch: (cause) => new DatabaseError({ cause }),
    }),
};

/**
 * Swappable infrastructure key with a production default: bare
 * `Effect.runPromise(program)` uses the real database; tests override with
 * `Effect.provide(program, databaseLayerMock(client))` or
 * `Effect.provideService(Database, shape)`.
 */
export const Database = Context.Reference<DatabaseShape>(
  "kaneo/database/Database",
  { defaultValue: () => liveDatabase },
);

/** Production layer for runtimes that want the database wired explicitly. */
export const DatabaseLive: Layer.Layer<DatabaseShape> = Layer.succeed(
  Database,
  liveDatabase,
);

/** Test layer wrapping an in-memory/mock drizzle-shaped client. */
export function databaseLayerMock(client: unknown): Layer.Layer<DatabaseShape> {
  return Layer.succeed(Database, {
    query: (run) =>
      Effect.tryPromise({
        try: () => run(client as DatabaseInstance),
        catch: (cause) => new DatabaseError({ cause }),
      }),
  });
}
