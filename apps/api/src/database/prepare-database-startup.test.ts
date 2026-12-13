import { describe, expect, it, vi } from "vitest";
import {
  DatabaseStartupError,
  prepareDatabaseStartup,
} from "./prepare-database-startup";
import type { ResolvedDatabaseConfig } from "./resolve-database-url";

const okConfig: ResolvedDatabaseConfig = {
  connectionString: "postgresql://u:***@h:5432/db",
  source: "DATABASE_URL",
  host: "h",
  port: 5432,
  database: "db",
  username: "u",
  logConfig: {
    source: "DATABASE_URL",
    host: "h",
    port: 5432,
    database: "db",
    username: "u",
  },
};

function startup(
  overrides: Partial<Parameters<typeof prepareDatabaseStartup>[0]> = {},
) {
  return prepareDatabaseStartup({
    resolveConfig: () => okConfig,
    waitForDatabase: async () => {},
    runStartupMigrations: async () => {},
    logInfo: vi.fn(),
    logError: vi.fn(),
    ...overrides,
  });
}

describe("prepareDatabaseStartup", () => {
  it("runs readiness + migrations and logs the resolved config", async () => {
    const logInfo = vi.fn();
    const order: string[] = [];
    await startup({
      logInfo,
      waitForDatabase: async () => {
        order.push("wait");
      },
      runStartupMigrations: async () => {
        order.push("migrate");
      },
    });
    expect(order).toEqual(["wait", "migrate"]);
    expect(logInfo).toHaveBeenCalledWith(
      "🔄 Preparing database startup",
      okConfig.logConfig,
    );
  });

  it("fails with DatabaseStartupError when the config cannot resolve", async () => {
    const cause = new Error("missing password");
    const logError = vi.fn();
    const failure = await startup({
      resolveConfig: () => {
        throw cause;
      },
      logError,
    }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(DatabaseStartupError);
    expect((failure as DatabaseStartupError).message).toBe(
      "Database configuration failed during startup.",
    );
    expect((failure as DatabaseStartupError).cause).toBe(cause);
    expect(logError).toHaveBeenCalledWith(
      "❌ Database configuration failed",
      cause,
    );
  });

  it("fails with DatabaseStartupError when the database never becomes ready", async () => {
    const cause = new Error("connection refused");
    const logError = vi.fn();
    const failure = await startup({
      waitForDatabase: async () => {
        throw cause;
      },
      logError,
    }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(DatabaseStartupError);
    expect((failure as DatabaseStartupError).message).toBe(
      "Database startup failed for h:5432/db (source: DATABASE_URL). If you are running outside Docker Compose, use localhost or set DATABASE_URL explicitly.",
    );
    expect((failure as DatabaseStartupError).cause).toBe(cause);
    expect(logError).toHaveBeenCalledWith(
      "❌ Database readiness check failed",
      okConfig.logConfig,
      cause,
    );
  });

  it("fails with DatabaseStartupError when migrations fail", async () => {
    const cause = new Error("alter table boom");
    const logError = vi.fn();
    const failure = await startup({
      runStartupMigrations: async () => {
        throw cause;
      },
      logError,
    }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(DatabaseStartupError);
    expect((failure as DatabaseStartupError).message).toBe(
      "Database migrations failed for h:5432/db (source: DATABASE_URL).",
    );
    expect((failure as DatabaseStartupError).cause).toBe(cause);
    expect(logError).toHaveBeenCalledWith(
      "❌ Database migrations failed",
      okConfig.logConfig,
      cause,
    );
  });
});
