import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { expectEffectFailure } from "../effect/test";
import {
  InvalidRetryConfigError,
  WaitForDatabaseError,
  waitForDatabase,
} from "./wait-for-database";

describe("waitForDatabase (Effect)", () => {
  it("succeeds immediately when the query works", async () => {
    let calls = 0;
    await Effect.runPromise(
      waitForDatabase({
        query: async () => {
          calls += 1;
        },
      }),
    );
    expect(calls).toBe(1);
  });

  it("retries with the configured delay until the query succeeds", async () => {
    let calls = 0;
    const sleeps: number[] = [];
    await Effect.runPromise(
      waitForDatabase({
        query: async () => {
          calls += 1;
          if (calls < 3) throw new Error("nope");
        },
        sleep: async (delayMs) => {
          sleeps.push(delayMs);
        },
        retryDelayMs: 5,
      }),
    );
    expect(calls).toBe(3);
    expect(sleeps).toEqual([5, 5]);
  });

  it("fails with WaitForDatabaseError carrying the driver error", async () => {
    const driverError = new Error("connection refused");
    const error = await expectEffectFailure(
      waitForDatabase({
        query: async () => {
          throw driverError;
        },
        maxAttempts: 2,
        retryDelayMs: 0,
        sleep: async () => {},
      }),
      "WaitForDatabaseError",
    );
    expect((error as { cause: unknown }).cause).toBe(driverError);
    expect(error).toBeInstanceOf(WaitForDatabaseError);
  });

  it("rejects a non-positive maxAttempts with InvalidRetryConfigError", async () => {
    const error = await expectEffectFailure(
      waitForDatabase({ query: async () => {}, maxAttempts: 0 }),
      "InvalidRetryConfigError",
    );
    expect(error).toBeInstanceOf(InvalidRetryConfigError);
  });

  it("rejects a negative retryDelayMs with InvalidRetryConfigError", async () => {
    const error = await expectEffectFailure(
      waitForDatabase({ query: async () => {}, retryDelayMs: -1 }),
      "InvalidRetryConfigError",
    );
    expect(error).toBeInstanceOf(InvalidRetryConfigError);
  });
});
