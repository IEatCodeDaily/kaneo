import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectEffectFailure } from "../effect/test";
import {
  DatabaseConfigError,
  resolveDatabaseConfig,
  resolveDatabaseConfigEffect,
} from "./resolve-database-url";

describe("resolveDatabaseConfigEffect", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("prefers DATABASE_URL when set", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://u:p@dbhost:6543/kaneodb");
    const config = await Effect.runPromise(resolveDatabaseConfigEffect);
    expect(config.source).toBe("DATABASE_URL");
    expect(config.connectionString).toBe(
      "postgresql://u:p@dbhost:6543/kaneodb",
    );
    expect(config.logConfig).toEqual({
      source: "DATABASE_URL",
      host: "dbhost",
      port: 6543,
      database: "kaneodb",
      username: "u",
    });
  });

  it("derives a connection string from POSTGRES_* variables", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("POSTGRES_PASSWORD", "secret");
    vi.stubEnv("POSTGRES_HOST", "pg.internal");
    vi.stubEnv("POSTGRES_PORT", "5433");
    vi.stubEnv("POSTGRES_DB", "kaneo");
    vi.stubEnv("POSTGRES_USER", "admin");
    const config = await Effect.runPromise(resolveDatabaseConfigEffect);
    expect(config.source).toBe("POSTGRES_ENV");
    // The pool needs the real credentials; only logConfig redacts them.
    expect(config.connectionString).toBe(
      "postgresql://admin:secret@pg.internal:5433/kaneo",
    );
    expect(config.host).toBe("pg.internal");
    expect(config.port).toBe(5433);
    expect(config.database).toBe("kaneo");
    expect(config.username).toBe("admin");
  });

  it("fails with DatabaseConfigError when the password is missing", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("POSTGRES_HOST", "pg.internal");
    const error = await expectEffectFailure(
      resolveDatabaseConfigEffect,
      "DatabaseConfigError",
    );
    expect(error).toBeInstanceOf(DatabaseConfigError);
    expect(error.message).toBe(
      "POSTGRES_PASSWORD must be set when deriving DATABASE_URL from POSTGRES_* variables",
    );
  });

  it("falls back to the local connection string", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const config = await Effect.runPromise(resolveDatabaseConfigEffect);
    expect(config.source).toBe("LOCAL_FALLBACK");
    expect(config.connectionString).toBe("postgresql://localhost:5432/kaneo");
  });

  it("keeps the synchronous boundary for legacy callers", () => {
    vi.stubEnv("DATABASE_URL", "postgresql://u:p@dbhost:6543/kaneodb");
    const config = resolveDatabaseConfig();
    expect(config.connectionString).toBe(
      "postgresql://u:p@dbhost:6543/kaneodb",
    );
  });
});
