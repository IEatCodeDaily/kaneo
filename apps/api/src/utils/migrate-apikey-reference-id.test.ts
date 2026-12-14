import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { databaseLayerMock, MigrationError } from "../database/service";
import { expectEffectFailure } from "../effect/test";
import { migrateApiKeyReferenceIdEffect } from "./migrate-apikey-reference-id";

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

describe("migrateApiKeyReferenceIdEffect()", () => {
  it("skips when the apikey table does not exist", async () => {
    const { db, calls } = queueDb([{ rows: [{ exists: false }] }]);
    await Effect.runPromise(
      Effect.provide(migrateApiKeyReferenceIdEffect(), databaseLayerMock(db)),
    );
    expect(calls).toHaveLength(1);
  });

  it("runs the column/index repairs on an existing table", async () => {
    // probes + DDL in order: table exists, reference_id absent, config_id
    // absent, user_id absent, ADD reference_id, ADD config_id, config_id
    // backfill, config index probe + create, reference index probe + create,
    // key index probe + create
    const { db } = queueDb([
      { rows: [{ exists: true }] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
    ]);
    await Effect.runPromise(
      Effect.provide(migrateApiKeyReferenceIdEffect(), databaseLayerMock(db)),
    );
  });

  it("maps failures to MigrationError", async () => {
    const failure = await expectEffectFailure(
      Effect.provide(
        migrateApiKeyReferenceIdEffect(),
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
