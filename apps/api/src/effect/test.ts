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
  /** Relational-API canned results, keyed by table name: `{ first, many }`. */
  query?: Record<string, { first?: unknown; many?: unknown[] }>;
};

export function fakeDb(result: FakeDbResult = {}): unknown {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  // Each `db.select(...)` call (one per query builder) consumes the next
  // queue entry when `selectQueue` is canned, so multi-query controllers get
  // per-query rows in call order.
  let queueIndex = 0;
  let pendingRows: unknown[] = [];
  chain.select = () => {
    if (result.selectQueue) {
      pendingRows =
        result.selectQueue[
          Math.min(queueIndex, result.selectQueue.length - 1)
        ] ?? [];
      queueIndex += 1;
    } else {
      pendingRows = result.select ?? [];
    }
    return chain;
  };
  chain.from = self;
  chain.innerJoin = self;
  chain.leftJoin = self;
  chain.where = self;
  chain.set = self;
  const resolveRows = () => Promise.resolve(pendingRows);
  const resolveReturning = () => {
    const rows = Promise.resolve(result.returningRows ?? pendingRows);
    // Query builders expose `.execute()` after `.returning()`; it resolves the
    // same rows (drizzle semantics — NOT the raw `db.execute` driver shape).
    const builder = rows as Promise<unknown[]> & {
      execute: () => Promise<unknown[]>;
    };
    builder.execute = () => rows;
    return builder;
  };
  chain.returning = resolveReturning;
  chain.limit = () => Promise.resolve(resolveRows());
  // The chain itself is thenable, so returning it keeps `await ...orderBy()`
  // working while letting drizzle continue with `.limit()`/`.execute()`.
  chain.orderBy = self;
  const executeRows = () => {
    // Await strips promise-level props, so the driver `.rows` rides on the
    // resolved array itself (an array is the query-builder face; `.rows` is
    // the raw driver face).
    const arr = Object.assign([...pendingRows], {
      rows: result.rows ?? [],
    }) as unknown[] & { rows: unknown[] };
    const p = Promise.resolve(arr) as Promise<typeof arr> & {
      execute: () => Promise<typeof arr>;
    };
    p.execute = () => p;
    return p;
  };
  chain.execute = executeRows;
  chain.insert = self;
  chain.update = self;
  chain.delete = self;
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
  // A bare `await db.select()...` (no terminal builder) resolves the rows.
  // biome-ignore lint/suspicious/noThenProperty: drizzle builders are thenable; the fake must be too
  chain.then = (
    onFulfilled: (value: unknown[]) => unknown,
    onRejected: (reason: unknown) => unknown,
  ) => resolveRows().then(onFulfilled, onRejected);
  return chain;
}
