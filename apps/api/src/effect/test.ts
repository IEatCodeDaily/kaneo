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
export type FakeDbResult = { select?: unknown[]; rows?: unknown[] };

export function fakeDb(result: FakeDbResult = {}): unknown {
  const rows = result.select ?? [];
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  chain.select = self;
  chain.from = self;
  chain.innerJoin = self;
  chain.where = self;
  chain.set = self;
  chain.limit = () => Promise.resolve(rows);
  chain.orderBy = () => Promise.resolve(rows);
  chain.execute = () => Promise.resolve({ rows: result.rows ?? [] });
  chain.insert = self;
  chain.update = self;
  chain.delete = self;
  chain.values = () => Promise.resolve({});
  chain.returning = self;
  // A bare `await db.select()...` (no terminal builder) resolves the rows.
  // biome-ignore lint/suspicious/noThenProperty: drizzle builders are thenable; the fake must be too
  chain.then = (
    onFulfilled: (value: unknown[]) => unknown,
    onRejected: (reason: unknown) => unknown,
  ) => Promise.resolve(rows).then(onFulfilled, onRejected);
  return chain;
}
