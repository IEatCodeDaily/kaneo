import { Cause, Effect, Exit } from "effect";
import { expect, it } from "vitest";

/**
 * `it.effect`-style vitest runner for Effect programs. Runs the program and
 * fails the test with the squashed cause on any failure (tagged errors
 * included). The repo pins vitest 4 while @effect/vitest peers on vitest 5,
 * so this local helper provides the shape instead of the package — see
 * ./README.md "Testing".
 */
export function itEffect<A, E>(
  name: string,
  program: Effect.Effect<A, E>,
  timeout?: number,
): void {
  it(
    name,
    async () => {
      const exit = await Effect.runPromiseExit(program);
      if (Exit.isFailure(exit)) throw Cause.squash(exit.cause);
      return exit.value;
    },
    timeout,
  );
}

/**
 * Asserts a program fails with the named `_tag` and returns the error.
 */
export async function expectEffectFailure<E>(
  program: Effect.Effect<unknown, E>,
  tag: string,
): Promise<E> {
  const exit = await Effect.runPromiseExit(program);
  if (Exit.isFailure(exit)) {
    const error = Cause.squash(exit.cause) as E;
    expect(
      (error as { _tag?: string })._tag,
      `expected ${tag}, got ${(error as { _tag?: string })._tag ?? String(error)}`,
    ).toBe(tag);
    return error;
  }
  throw new Error(`expected program to fail with ${tag}, but it succeeded`);
}

/**
 * Minimal drizzle-shaped in-memory client for unit tests. Canned rows are
 * returned through any select chain; `execute` resolves `{ rows }`;
 * `insert().values()` resolves without touching anything.
 */
export type FakeDbResult = {
  select?: unknown[];
  /** Per-query rows consumed in call order (one entry per db.select call). */
  selectQueue?: unknown[][];
  rows?: unknown[];
  /** Rows resolved by insert/update/delete `.returning()` chains. */
  returningRows?: unknown[];
  /** Extra driver-face payload (e.g. row-query's `summary`) on `.execute()`. */
  summary?: unknown;
  /** Relational-API canned results, keyed by table name: `{ first, many }`. */
  query?: Record<string, { first?: unknown; many?: unknown[] }>;
};

export function fakeDb(result: FakeDbResult = {}): unknown {
  const chain: Record<string, unknown> = {};
  // Each `db.select(...)` call (one per query builder) consumes the next
  // queue entry when `selectQueue` is canned, so multi-query controllers get
  // per-query rows in call order.
  let queueIndex = 0;
  let lastRows: unknown[] = [];
  const takeSelectRows = () => {
    if (result.selectQueue) {
      const rows =
        result.selectQueue[
          Math.min(queueIndex, result.selectQueue.length - 1)
        ] ?? [];
      queueIndex += 1;
      return rows;
    }
    return result.select ?? [];
  };
  // E2: builders are per-call objects with their own row snapshot, so two
  // in-flight selects (a `Promise.all` over two queries) resolve their own
  // rows instead of racing on one shared slot.
  const makeBuilder = (rows: unknown[]) => {
    const resolveReturning = () => {
      const out = Promise.resolve(result.returningRows ?? rows);
      // Query builders expose `.execute()` after `.returning()`; it resolves
      // the same rows (drizzle semantics — NOT the raw `db.execute` shape).
      const builder = out as Promise<unknown[]> & {
        execute: () => Promise<unknown[]>;
      };
      builder.execute = () => out;
      return builder;
    };
    const builder: Record<string, unknown> = {};
    const self = () => builder;
    builder.from = self;
    builder.innerJoin = self;
    builder.leftJoin = self;
    builder.where = self;
    builder.set = self;
    builder.orderBy = self;
    // E4: drizzle subquery face — a select used as a join source is aliased
    // (`.as("name")`); the fake only needs it to stay chain-transparent.
    builder.as = self;
    // E2: Postgres row locks (`.for("update")`) are chain-transparent.
    builder.for = self;
    // E2: aggregations (`.groupBy(...)`) are chain-transparent.
    builder.groupBy = self;
    builder.returning = resolveReturning;
    builder.limit = () => {
      const p = Promise.resolve(rows) as Promise<unknown[]> & {
        offset: () => Promise<unknown[]>;
      };
      // E2-final: `.limit(n).offset(m)` chains resolve the same rows.
      p.offset = () => p;
      return p;
    };
    // E4-fix: controllers page activity as `.offset(n).limit(m)` — the same
    // chain face in the reverse order.
    builder.offset = () => {
      const p = Promise.resolve(rows) as Promise<unknown[]> & {
        limit: () => Promise<unknown[]>;
      };
      p.limit = () => p;
      return p;
    };
    builder.execute = () => {
      // The driver `.rows` rides on the resolved array itself (an array is
      // the query-builder face; `.rows` is the raw driver face).
      const arr = Object.assign([...rows], {
        rows: result.rows ?? [],
      }) as unknown[] & { rows: unknown[] };
      const p = Promise.resolve(arr) as Promise<typeof arr> & {
        execute: () => Promise<typeof arr>;
      };
      p.execute = () => p;
      return p;
    };
    // Await strips promise-level props, so a bare `await db.select()...`
    // (no terminal builder) resolves the builder's own rows.
    // biome-ignore lint/suspicious/noThenProperty: drizzle builders are thenable; the fake must be too
    builder.then = (
      onFulfilled: (value: unknown[]) => unknown,
      onRejected: (reason: unknown) => unknown,
    ) => Promise.resolve(rows).then(onFulfilled, onRejected);
    return builder;
  };
  chain.select = () => {
    lastRows = takeSelectRows();
    return makeBuilder(lastRows);
  };
  // E2: Postgres-only `selectDistinctOn` shares the select path (same
  // queue-consumption and per-builder rows as `select`).
  chain.selectDistinctOn = chain.select;
  // E4: `selectDistinct` is the same select path without the Postgres target.
  chain.selectDistinct = chain.select;
  const resolveReturning = () => {
    const rows = Promise.resolve(result.returningRows ?? lastRows);
    const builder = rows as Promise<unknown[]> & {
      execute: () => Promise<unknown[]>;
    };
    builder.execute = () => rows;
    return builder;
  };
  chain.returning = resolveReturning;
  chain.execute = () => {
    const arr = Object.assign([...lastRows], {
      rows: result.rows ?? [],
      ...(result.summary !== undefined ? { summary: result.summary } : {}),
    }) as unknown[] & { rows: unknown[] };
    const p = Promise.resolve(arr) as Promise<typeof arr> & {
      execute: () => Promise<typeof arr>;
    };
    p.execute = () => p;
    return p;
  };
  const chainSelf = () => chain;
  // The insert/update/delete face still chains on the shared chain object;
  // only the select path moved to per-call builders.
  chain.from = chainSelf;
  chain.where = chainSelf;
  chain.set = chainSelf;
  chain.orderBy = chainSelf;
  chain.limit = () => Promise.resolve(lastRows);
  chain.insert = chainSelf;
  chain.update = chainSelf;
  chain.delete = chainSelf;
  // insert(...).values(...) stays thenable to `{}` (E0 pin) while exposing
  // `.returning()` for the insert-...-returning call sites.
  chain.values = () => {
    const insertChain: Record<string, unknown> = {
      returning: resolveReturning,
      onConflictDoNothing: () => insertChain,
      onConflictDoUpdate: () => insertChain,
      // biome-ignore lint/suspicious/noThenProperty: drizzle builders are thenable; the fake must be too
      then: (
        onFulfilled: (value: unknown) => unknown,
        onRejected: (reason: unknown) => unknown,
      ) => Promise.resolve({}).then(onFulfilled, onRejected),
    };
    return insertChain;
  };
  const tables = result.query ?? {};
  chain.query = new Proxy(
    {},
    {
      get: (_t, table) => ({
        findFirst: () => Promise.resolve(tables[table as string]?.first),
        findMany: () => Promise.resolve(tables[table as string]?.many ?? []),
      }),
    },
  );
  chain.transaction = (run: (tx: unknown) => unknown) => run(chain);
  // `await db` (no builder) resolves the last select's rows.
  // biome-ignore lint/suspicious/noThenProperty: drizzle builders are thenable; the fake must be too
  chain.then = (
    onFulfilled: (value: unknown[]) => unknown,
    onRejected: (reason: unknown) => unknown,
  ) => Promise.resolve(lastRows).then(onFulfilled, onRejected);
  return chain;
}
