import { Cause, Effect, Exit } from "effect";
import { HTTPException } from "hono/http-exception";
import { describe, expect, it } from "vitest";
import {
  parseMilestoneDescription,
  parseMilestoneDescriptionEffect,
  parseMilestoneName,
  parseMilestoneNameEffect,
  parseMilestoneRank,
  parseMilestoneRankEffect,
  parseMilestoneTargetDate,
  parseMilestoneTargetDateEffect,
} from "./milestone-fields";

/** Sync face: returns the thrown HTTPException, or null on success. */
const syncFailureOf = (run: () => unknown): unknown => {
  try {
    run();
    return null;
  } catch (error) {
    return error;
  }
};

/** Effect face: returns the typed failure, or null on success. */
const effectFailureOf = async (
  program: Effect.Effect<unknown, unknown>,
): Promise<unknown> => {
  const exit = await Effect.runPromiseExit(program);
  return Exit.isFailure(exit) ? Cause.squash(exit.cause) : null;
};

/** Both faces must agree on status and the exact pre-migration message. */
const expectSameFailure = (syncError: unknown, effectError: unknown) => {
  const http = syncError as HTTPException;
  const typed = effectError as {
    status?: number;
    constructor?: { status?: number };
    message?: string;
  };
  expect(http?.status).toBe(typed?.status ?? typed?.constructor?.status);
  expect(http?.message).toBe(typed?.message);
};

describe("milestone-fields parity", () => {
  it("name: required, ≤255, trimmed — both faces agree", async () => {
    expectSameFailure(
      syncFailureOf(() => parseMilestoneName("   ")),
      await effectFailureOf(parseMilestoneNameEffect("   ")),
    );
    expectSameFailure(
      syncFailureOf(() => parseMilestoneName("x".repeat(256))),
      await effectFailureOf(parseMilestoneNameEffect("x".repeat(256))),
    );
    expect(parseMilestoneName("  Plan  ")).toBe("Plan");
    expect(await Effect.runPromise(parseMilestoneNameEffect("  Plan  "))).toBe(
      "Plan",
    );
  });

  it("description: blank → null, ≤65535 — both faces agree", async () => {
    expect(parseMilestoneDescription("  ")).toBeNull();
    expect(
      await Effect.runPromise(parseMilestoneDescriptionEffect("  ")),
    ).toBeNull();
    expectSameFailure(
      syncFailureOf(() => parseMilestoneDescription("x".repeat(65536))),
      await effectFailureOf(
        parseMilestoneDescriptionEffect("x".repeat(65536)),
      ),
    );
    expect(
      await Effect.runPromise(parseMilestoneDescriptionEffect(" body ")),
    ).toBe("body");
  });

  it("targetDate: date-only or null — both faces agree", async () => {
    expectSameFailure(
      syncFailureOf(() => parseMilestoneTargetDate("2026/01/02")),
      await effectFailureOf(parseMilestoneTargetDateEffect("2026/01/02")),
    );
    expect(parseMilestoneTargetDate(null)).toBeNull();
    expect(
      await Effect.runPromise(parseMilestoneTargetDateEffect("2026-01-02")),
    ).toBe("2026-01-02");
  });

  it("rank: integer, defaults to 0 — both faces agree", async () => {
    expectSameFailure(
      syncFailureOf(() => parseMilestoneRank(1.5)),
      await effectFailureOf(parseMilestoneRankEffect(1.5)),
    );
    expect(parseMilestoneRank(undefined)).toBe(0);
    expect(await Effect.runPromise(parseMilestoneRankEffect(7))).toBe(7);
  });
});
