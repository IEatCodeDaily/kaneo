import { Data, Effect, Schedule } from "effect";

export class WaitForDatabaseError extends Data.TaggedError(
  "WaitForDatabaseError",
)<{
  readonly cause: unknown;
}> {
  static status = 500;
}

export class InvalidRetryConfigError extends Data.TaggedError(
  "InvalidRetryConfigError",
)<{
  readonly reason: string;
}> {
  static status = 500;
}

type WaitForDatabaseOptions = {
  query: () => Promise<unknown>;
  sleep?: (delayMs: number) => Promise<void>;
  maxAttempts?: number;
  retryDelayMs?: number;
};

function defaultSleep(delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

/**
 * Polls the database until the query succeeds. Effect-native: the retry
 * schedule is a value, failures are typed (`WaitForDatabaseError`), and the
 * caller decides how to run it. Invalid retry configuration fails with
 * `InvalidRetryConfigError` instead of throwing.
 */
export const waitForDatabase = (
  options: WaitForDatabaseOptions,
): Effect.Effect<void, WaitForDatabaseError | InvalidRetryConfigError> =>
  Effect.gen(function* () {
    const {
      query,
      sleep = defaultSleep,
      maxAttempts = 30,
      retryDelayMs = 1_000,
    } = options;

    if (maxAttempts < 1) {
      return yield* new InvalidRetryConfigError({
        reason: `maxAttempts must be at least 1, got ${maxAttempts}`,
      });
    }

    if (retryDelayMs < 0) {
      return yield* new InvalidRetryConfigError({
        reason: `retryDelayMs must be non-negative, got ${retryDelayMs}`,
      });
    }

    // The first try is free; `recurs` allows the remaining attempts. The tap
    // runs only when another attempt follows, never after the last failure.
    const retries = Schedule.recurs(maxAttempts - 1).pipe(
      Schedule.tap(() => Effect.promise(() => sleep(retryDelayMs))),
    );

    return yield* Effect.tryPromise({
      try: () => query(),
      catch: (cause) => new WaitForDatabaseError({ cause }),
    }).pipe(Effect.retry(retries));
  });
