import { DEFAULT_ROLE_NAMES, defaultRolePayloads } from "@kaneo/permissions";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { DatabaseError, databaseLayerMock } from "../database/service";
import { expectEffectFailure } from "../effect/test";
import { seedDefaultOrganizationRolesEffect } from "./seed-default-organization-roles";

type ExecuteResult = { rows: Array<Record<string, unknown>> };

/**
 * Stateful fake: `execute` answers from a queue (information_schema probes
 * first), `select` chains answer from `selectResults`, `insert` records the
 * batched values.
 */
function seedDb(handlers: {
  executeResults: ExecuteResult[];
  selectResults: unknown[][];
}) {
  const inserts: unknown[][] = [];
  const db = {
    execute: async () => {
      const next = handlers.executeResults.shift();
      if (!next) throw new Error("unexpected execute call");
      return next;
    },
    select: () => {
      const chain: Record<string, unknown> = {};
      const self = () => chain;
      chain.from = self;
      chain.where = self;
      chain.limit = async () => handlers.selectResults.shift() ?? [];
      // biome-ignore lint/suspicious/noThenProperty: drizzle builders are thenable; the fake must be too
      chain.then = (
        onFulfilled: (value: unknown[]) => unknown,
        onRejected: (reason: unknown) => unknown,
      ) =>
        Promise.resolve(handlers.selectResults.shift() ?? []).then(
          onFulfilled,
          onRejected,
        );
      return chain;
    },
    insert: () => ({
      values: async (values: unknown[]) => {
        inserts.push(values);
        return {};
      },
    }),
  };
  return { db, inserts };
}

const run = (client: unknown) =>
  Effect.provide(
    seedDefaultOrganizationRolesEffect(),
    databaseLayerMock(client),
  );

describe("seedDefaultOrganizationRolesEffect()", () => {
  it("skips when the organization_role table does not exist", async () => {
    const { db, inserts } = seedDb({
      executeResults: [{ rows: [{ exists: false }] }],
      selectResults: [],
    });
    await Effect.runPromise(run(db));
    expect(inserts).toEqual([]);
  });

  it("does nothing when there are no organizations", async () => {
    const { db, inserts } = seedDb({
      executeResults: [{ rows: [{ exists: true }] }],
      selectResults: [[]],
    });
    await Effect.runPromise(run(db));
    expect(inserts).toEqual([]);
  });

  it("inserts every missing default role per organization", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-13T00:00:00Z") });
    const { db, inserts } = seedDb({
      executeResults: [{ rows: [{ exists: true }] }],
      selectResults: [[{ id: "org-1" }], []],
    });
    await Effect.runPromise(run(db));
    vi.useRealTimers();
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toBeDefined();
    const rows = (inserts[0] ?? []) as Array<Record<string, unknown>>;
    expect(rows.map((row) => row.organizationId)).toEqual([
      "org-1",
      "org-1",
      "org-1",
    ]);
    expect(rows.map((row) => row.role)).toEqual([...DEFAULT_ROLE_NAMES]);
    const first = rows[0] as Record<string, unknown>;
    expect(JSON.parse(String(first.permission))).toEqual(
      defaultRolePayloads[first.role as keyof typeof defaultRolePayloads],
    );
  });

  it("only inserts the roles that are missing", async () => {
    const { db, inserts } = seedDb({
      executeResults: [{ rows: [{ exists: true }] }],
      selectResults: [
        [{ id: "org-1" }],
        [{ organizationId: "org-1", role: DEFAULT_ROLE_NAMES[0] }],
      ],
    });
    await Effect.runPromise(run(db));
    expect(inserts[0]).toBeDefined();
    const rows = (inserts[0] ?? []) as Array<Record<string, unknown>>;
    expect(rows.map((row) => row.role)).not.toContain(DEFAULT_ROLE_NAMES[0]);
    expect(rows).toHaveLength(DEFAULT_ROLE_NAMES.length - 1);
  });

  it("maps failures to DatabaseError", async () => {
    const failure = await expectEffectFailure(
      run({
        execute: async () => {
          throw new Error("boom");
        },
      }),
      "DatabaseError",
    );
    expect(failure).toBeInstanceOf(DatabaseError);
  });
});
