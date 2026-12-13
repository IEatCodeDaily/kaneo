import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { MigrationError, databaseLayerMock } from "../database/service";
import { expectEffectFailure } from "../effect/test";
import { migrateSessionColumnEffect } from "./migrate-session-column";

type ExecuteResult = { rows: Array<Record<string, unknown>> };

function queueDb(executeResults: ExecuteResult[]) {
  const calls: string[] = [];
  const db = {
    execute: async (query: unknown) => {
      calls.push(String((query as { text?: string })?.text ?? "query"));
      const next = executeResults.shift();
      if (!next) throw new Error("unexpected execute call");
      return next;
    },
  };
  return { db, calls };
}

describe("migrateSessionColumnEffect()", () => {
  it("skips everything when the session table does not exist", async () => {
    // session table missing, invitation table missing
    const { db, calls } = queueDb([
      { rows: [{ exists: false }] },
      { rows: [{ exists: false }] },
    ]);
    await Effect.runPromise(
      Effect.provide(migrateSessionColumnEffect(), databaseLayerMock(db)),
    );
    expect(calls).toHaveLength(2);
  });

  it("leaves an up-to-date session table alone", async () => {
    // probes: session exists, old column absent, new column absent,
    // invitation exists, created_at present
    const { db, calls } = queueDb([
      { rows: [{ exists: true }] },
      { rows: [] },
      { rows: [] },
      { rows: [{ exists: true }] },
      { rows: [{ column_name: "created_at" }] },
    ]);
    await Effect.runPromise(
      Effect.provide(migrateSessionColumnEffect(), databaseLayerMock(db)),
    );
    expect(calls.some((call) => call.includes("RENAME COLUMN"))).toBe(false);
    expect(calls.some((call) => call.includes("ADD COLUMN"))).toBe(false);
  });

  it("maps failures to MigrationError", async () => {
    const failure = await expectEffectFailure(
      Effect.provide(
        migrateSessionColumnEffect(),
        databaseLayerMock({
          execute: async () => {
            throw new Error("boom");
          },
        }),
      ),
      "MigrationError",
    );
    expect(failure).toBeInstanceOf(MigrationError);
  });
});
