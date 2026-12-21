import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import db from "../../../apps/api/src/database";
import { drainEventHandlers } from "../../../apps/api/src/events";

const currentDir = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = resolve(currentDir, "../../../apps/api/drizzle");

let migrationPromise: Promise<void> | null = null;

function getDatabaseName(connectionString: string) {
  return new URL(connectionString).pathname.replace(/^\//, "");
}

function getAdminDatabaseUrl(connectionString: string) {
  const url = new URL(connectionString);
  url.pathname = "/postgres";
  return url.toString();
}

function quoteIdentifier(identifier: string) {
  return `"${identifier.replaceAll('"', '""')}"`;
}

async function ensureTestDatabaseExists() {
  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error("DATABASE_URL must be defined for integration tests");
  }

  const databaseName = getDatabaseName(connectionString);

  if (!databaseName.endsWith("_test")) {
    throw new Error(
      `Refusing to manage non-test database "${databaseName}". DATABASE_URL must point to a test database.`,
    );
  }

  const adminClient = new Client({
    connectionString: getAdminDatabaseUrl(connectionString),
  });

  await adminClient.connect();

  try {
    const result = await adminClient.query(
      "SELECT 1 FROM pg_database WHERE datname = $1",
      [databaseName],
    );

    if (result.rowCount === 0) {
      await adminClient.query(
        `CREATE DATABASE ${quoteIdentifier(databaseName)}`,
      );
    }
  } finally {
    await adminClient.end();
  }
}

export async function ensureTestDatabaseMigrated() {
  if (!migrationPromise) {
    migrationPromise = (async () => {
      await ensureTestDatabaseExists();
      const connectionString = process.env.DATABASE_URL;
      if (!connectionString) {
        throw new Error("DATABASE_URL must be defined for integration tests");
      }
      // Session advisory lock on a dedicated connection serializes concurrent
      // vitest workers: drizzle migrate on a fresh DB is not concurrency-safe
      // (two workers raced into the same FK ALTER and one got 42710).
      const migrationConnectionString = process.env.DATABASE_URL;
      if (!migrationConnectionString) {
        throw new Error("DATABASE_URL must be defined for integration tests");
      }
      const lock = new Client({ connectionString: migrationConnectionString });
      await lock.connect();
      try {
        await lock.query("SELECT pg_advisory_lock(727411)");
        try {
          await migrate(db, {
            migrationsFolder,
          });
        } finally {
          await lock.query("SELECT pg_advisory_unlock(727411)");
        }
      } finally {
        await lock.end();
      }
    })();
  }

  try {
    await migrationPromise;
  } catch (error) {
    migrationPromise = null;
    throw error;
  }
}

export async function resetTestDatabase() {
  await ensureTestDatabaseMigrated();

  // Derive the table list from the database rather than hardcoding it. The
  // previous hardcoded list silently rotted through the workspace/project ->
  // organization/board rename: it still named "project", "workspace", and
  // "workspace_member", so every TRUNCATE raised 42P01 and took down the whole
  // suite. Reading pg_tables keeps this correct across future renames.
  const truncate = sql.raw(`
      DO $$
      DECLARE
        tables text;
      BEGIN
        SELECT string_agg(format('%I.%I', schemaname, tablename), ', ')
          INTO tables
          FROM pg_tables
         WHERE schemaname = 'public'
           AND tablename <> '__drizzle_migrations';

        IF tables IS NOT NULL THEN
          EXECUTE 'TRUNCATE TABLE ' || tables || ' RESTART IDENTITY CASCADE';
        END IF;
      END $$;
    `);

  // Serialize resets across concurrent vitest workers with the same
  // advisory lock the migration uses: two workers truncating concurrently
  // race each other's fixtures mid-test (FK/unique violations surface as
  // random cross-suite failures).
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL must be defined for integration tests");
  }
  const lock = new Client({ connectionString });
  await lock.connect();
  await lock.query("SELECT pg_advisory_lock(727411)");
  try {
    // Drain in-flight event-handler writes BEFORE truncating: they are
    // fire-and-forget by design and would otherwise land after the
    // truncate, violating FKs as unhandled rejections (and occasionally
    // interleaving with the next test's inserts).
    await drainEventHandlers();
    // A handler's synchronous tail can spawn follow-up work that only
    // registers as pending on the next macrotask; flush and drain again
    // so the truncate sees a fully quiesced bus.
    await new Promise((resolve) => setImmediate(resolve));
    await drainEventHandlers();
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await db.execute(truncate);
        return;
      } catch (error) {
        const cause = error instanceof Error ? error.cause : undefined;
        const code =
          cause && typeof cause === "object" && "code" in cause
            ? cause.code
            : undefined;
        if (code !== "40P01" || attempt === 3) throw error;

        // PostgreSQL deadlocks are transaction-retry conditions. Fire-and-forget
        // event work can briefly race the next test's ACCESS EXCLUSIVE locks;
        // back off until that work releases its relation locks.
        await new Promise((resolve) => setTimeout(resolve, attempt * 250));
      }
    }
  } finally {
    try {
      await lock.query("SELECT pg_advisory_unlock(727411)");
    } finally {
      await lock.end();
    }
  }
}
