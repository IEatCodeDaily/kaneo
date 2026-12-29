import "./instrument";

// Loaded for their side effect: they register the activity and notification
// event handlers. Without them, task changes record no activity and notify nobody.
import "./activity/subscribers";
import "./notification/subscribers";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Cause, Effect, Exit } from "effect";
import { createFetch } from "./app-fetch";
import { reconcile as reconcileDataTables } from "./data-table/store";
import { getDatabase } from "./database";
import { prepareDatabaseStartup } from "./database/prepare-database-startup";
import { waitForDatabase } from "./database/wait-for-database";
import { drainEventHandlers, shutdownEventBus } from "./events";
import { startMapleMetrics } from "./maple-metrics";
import { migrateColumns } from "./migrations/column-migration";
import { initializePlugins } from "./plugins";
import { initializeScheduler, shutdownScheduler } from "./scheduler";
import { withShutdownDeadline } from "./shutdown-deadline";
import { deferred } from "./utils/deferred";
import { migrateApiKeyReferenceId } from "./utils/migrate-apikey-reference-id";
import { migrateNotificationPreferencesSchema } from "./utils/migrate-notification-preferences-schema";
import { migrateOrganizationUserEmail } from "./utils/migrate-organization-user-email";
import { migrateSessionColumn } from "./utils/migrate-session-column";
import { seedDefaultOrganizationRoles } from "./utils/seed-default-organization-roles";
import { initializeWebSocketAdapter, shutdownWebSocketAdapter } from "./ws";
import { registerProjectSyncBroadcast } from "./ws/project-sync-broadcast";
import { registerRepoSyncBroadcast } from "./ws/repo-sync-broadcast";
import { websocket } from "./ws/upgrade";

/*
  C1b: createApp returns the plain fetch path (app-fetch.ts); the Hono
  composition stays in legacy-hono-app.ts for the tests that pin it. Production
  serves through Bun with ws/upgrade.ts's socket face.
*/
export function createApp() {
  const fetch = createFetch();
  return {
    app: {
      fetch,
      request: (input: string | URL, init?: RequestInit) =>
        fetch(new Request(new URL(input, "http://localhost"), init)),
    },
  };
}
export type { AppType } from "./legacy-hono-app";

const createdApp = createApp();
const { app } = createdApp;

export async function runStartupTasks() {
  const currentDir = dirname(fileURLToPath(import.meta.url));

  await prepareDatabaseStartup({
    waitForDatabase: () =>
      Effect.runPromise(
        waitForDatabase({
          query: async () => {
            await getDatabase().execute(sql`SELECT 1`);
          },
        }),
      ),
    runStartupMigrations: async () => {
      await migrateOrganizationUserEmail();
      await migrateSessionColumn();

      console.log("🔄 Migrating database...");
      await migrate(getDatabase(), {
        migrationsFolder: `${currentDir}/../drizzle`,
      });
      console.log("✅ Database migrated successfully!");
    },
  });

  // After Drizzle migrations: apikey table must exist so we can align columns
  // with Better Auth (reference_id + nullable user_id).
  await migrateApiKeyReferenceId();

  await migrateNotificationPreferencesSchema();
  // GitHub/Gitea are first-class Repos now; never recreate legacy board/task
  // integrations during startup.
  await migrateColumns();
  await seedDefaultOrganizationRoles();

  // Runtime DDL self-heal for the kaneo_tables schema (docs §9.2). Best-effort:
  // a corrupt dynamic table must not take the whole API offline.
  try {
    const reports = await reconcileDataTables();
    if (reports.length > 0) {
      console.log(`🔧 Reconciled ${reports.length} data table(s)`);
    }
  } catch (error) {
    console.error("⚠️ Data table reconcile failed:", error);
  }

  initializePlugins();
  initializeScheduler();
  await initializeWebSocketAdapter();
  await registerRepoSyncBroadcast();
  await registerProjectSyncBroadcast();
}

export function createServer(
  port = 1337,
  idleTimeout = 255,
  handler: (
    req: Request,
    server: Bun.Server<unknown>,
  ) => Response | Promise<Response> = app.fetch,
) {
  return Bun.serve({
    port,
    fetch(req, server) {
      // Bun applies idleTimeout to streaming bodies too; MCP streams SSE, so a
      // quiet stream must not be cut. (Same instance Hono hands to ws upgrades.)
      if (new URL(req.url).pathname.startsWith("/api/mcp")) {
        server.timeout(req, 0);
      }
      return handler(req, server);
    },
    websocket,
    // Bun closes a connection after 10s without traffic by default, which would
    // cut slow AI/MCP responses. 255s is Bun's maximum; Cloudflare caps at 100s.
    idleTimeout,
  });
}

// KANEO_API_PORT exists so tests can boot the real entry beside a busy 1337.
// (Not PORT: Bun's own auto-serve reads that.)
export async function startServer(
  port = Number(process.env.KANEO_API_PORT) || 1337,
) {
  try {
    await runStartupTasks();
  } catch (error) {
    console.error("❌ Database migration failed!", error);
    process.exit(1);
  }

  let shuttingDown = false;
  let activeRequests = 0;
  const requestsDrained = deferred<void>();
  const metrics = startMapleMetrics();
  const server = createServer(port, undefined, async (request, bunServer) => {
    if (shuttingDown)
      return new Response("Server shutting down", { status: 503 });
    activeRequests++;
    try {
      const response = await app.fetch(request, bunServer);
      if (!shuttingDown && response) metrics?.record(response.status);
      return response;
    } finally {
      activeRequests--;
      if (shuttingDown && activeRequests === 0) requestsDrained.resolve();
    }
  });
  console.log(
    `⚡ API is running at ${process.env.KANEO_API_URL || "http://localhost:1337"}`,
  );

  const gracefulShutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;

    console.log("🛑 Shutting down gracefully...");
    const result = await Effect.runPromiseExit(
      Effect.scoped(
        Effect.gen(function* () {
          // Finalizers run in reverse order, even after a cleanup rejects.
          if (metrics) {
            yield* Effect.addFinalizer(() =>
              Effect.promise(() => metrics.stop()),
            );
          }
          // Do not wait for open WebSockets to close on their own.
          yield* Effect.addFinalizer(() =>
            Effect.promise(() => server.stop(true)),
          );
          // Do not dispose of listeners/transports if there may still be
          // writers. The failed drain goes straight to forced close and exit.
          yield* Effect.promise(() =>
            withShutdownDeadline(
              async () => {
                const schedulerStopped = shutdownScheduler();
                if (activeRequests === 0) requestsDrained.resolve();
                await Promise.all([schedulerStopped, requestsDrained.promise]);
                await drainEventHandlers();
              },
              5_000,
              "API work drain timed out",
            ),
          );
          shutdownEventBus();
          yield* Effect.promise(shutdownWebSocketAdapter);
        }),
      ),
    );
    if (Exit.isFailure(result)) {
      console.error("API shutdown failed:", Cause.pretty(result.cause));
      process.exit(1);
    }
    process.exit(0);
  };

  process.on("SIGTERM", () => {
    void gracefulShutdown();
  });

  process.on("SIGINT", () => {
    void gracefulShutdown();
  });
}

// `import.meta.main` is Bun's own entrypoint check (undefined under vitest/Node).
if (import.meta.main) {
  void startServer();
}
