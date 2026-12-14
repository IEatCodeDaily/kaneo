import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { waitForDatabase } from "../../../apps/api/src/database/wait-for-database";
import { expectEffectFailure } from "../../../apps/api/src/effect/test";

describe("wait-for-database", () => {
  it("fails with InvalidRetryConfigError when maxAttempts is less than 1", async () => {
    for (const maxAttempts of [0, -1]) {
      const error = await expectEffectFailure(
        waitForDatabase({
          query: async () => undefined,
          sleep: async () => undefined,
          maxAttempts,
        }),
        "InvalidRetryConfigError",
      );
      expect(error.reason).toContain("maxAttempts");
    }
  });

  it("fails with InvalidRetryConfigError when retryDelayMs is negative", async () => {
    const error = await expectEffectFailure(
      waitForDatabase({
        query: async () => undefined,
        sleep: async () => undefined,
        maxAttempts: 1,
        retryDelayMs: -1,
      }),
      "InvalidRetryConfigError",
    );
    expect(error.reason).toContain("retryDelayMs");
  });

  it("returns on the first successful query", async () => {
    const query = vi.fn().mockResolvedValue(undefined);

    await Effect.runPromise(
      waitForDatabase({
        query,
        sleep: async () => undefined,
        maxAttempts: 3,
      }),
    );

    expect(query).toHaveBeenCalledTimes(1);
  });

  it("retries transient failures until the query succeeds", async () => {
    const query = vi
      .fn()
      .mockRejectedValueOnce(new Error("getaddrinfo EAI_AGAIN postgres"))
      .mockRejectedValueOnce(new Error("getaddrinfo EAI_AGAIN postgres"))
      .mockResolvedValue(undefined);
    const sleep = vi.fn().mockResolvedValue(undefined);

    await Effect.runPromise(
      waitForDatabase({
        query,
        sleep,
        maxAttempts: 3,
        retryDelayMs: 25,
      }),
    );

    expect(query).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenNthCalledWith(1, 25);
    expect(sleep).toHaveBeenNthCalledWith(2, 25);
  });

  it("fails with the exact error the last attempt threw", async () => {
    const finalError = new Error("connection refused");

    const error = await expectEffectFailure(
      waitForDatabase({
        query: async () => {
          throw finalError;
        },
        sleep: async () => undefined,
        maxAttempts: 2,
      }),
      "WaitForDatabaseError",
    );
    expect(error.cause).toBe(finalError);
  });

  it("does not sleep after the final failed attempt", async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);

    const error = await expectEffectFailure(
      waitForDatabase({
        query: async () => {
          throw new Error("down");
        },
        sleep,
        maxAttempts: 3,
        retryDelayMs: 10,
      }),
      "WaitForDatabaseError",
    );
    expect((error.cause as Error).message).toBe("down");

    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("carries the last error after exhausting all retries", async () => {
    const finalError = new Error("getaddrinfo EAI_AGAIN postgres");
    const query = vi
      .fn()
      .mockRejectedValueOnce(new Error("temporary failure"))
      .mockRejectedValueOnce(finalError);

    const error = await expectEffectFailure(
      waitForDatabase({
        query,
        sleep: async () => undefined,
        maxAttempts: 2,
      }),
      "WaitForDatabaseError",
    );
    expect(error.cause).toBe(finalError);

    expect(query).toHaveBeenCalledTimes(2);
  });
});
