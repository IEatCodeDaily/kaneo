import { Cause, Effect, Exit, Schedule } from "effect";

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

export async function waitForDatabase({
  query,
  sleep = defaultSleep,
  maxAttempts = 30,
  retryDelayMs = 1_000,
}: WaitForDatabaseOptions): Promise<void> {
  if (maxAttempts < 1) {
    throw new RangeError(`maxAttempts must be at least 1, got ${maxAttempts}`);
  }

  if (retryDelayMs < 0) {
    throw new RangeError(
      `retryDelayMs must be non-negative, got ${retryDelayMs}`,
    );
  }

  // The first try is free; `recurs` allows the remaining attempts. The tap
  // runs only when another attempt follows, never after the last failure.
  const retries = Schedule.recurs(maxAttempts - 1).pipe(
    Schedule.tap(() => Effect.promise(() => sleep(retryDelayMs))),
  );

  const exit = await Effect.runPromiseExit(
    Effect.tryPromise({ try: () => query(), catch: (error) => error }).pipe(
      Effect.retry(retries),
    ),
  );

  // Callers and the startup message expect the driver's own error, not a wrapper.
  if (Exit.isFailure(exit)) throw Cause.squash(exit.cause);
}
