import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  Database,
  DatabaseError,
  databaseLayerMock,
} from "../database/service";
import { expectEffectFailure, fakeDb } from "../effect/test";
import { verifyApiKeyEffect } from "./verify-api-key";

const keyRow = {
  id: "key-1",
  referenceId: "user-1",
  userId: "legacy-user",
  name: "CI key",
  prefix: "kn_test",
  start: "kn_test_abc",
  enabled: true,
  expiresAt: null,
  permissions: JSON.stringify({ board: ["read"] }),
  refillInterval: null,
  refillAmount: null,
  lastRefillAt: null,
  rateLimitEnabled: false,
  rateLimitTimeWindow: null,
  rateLimitMax: null,
  requestCount: 0,
  remaining: null,
  lastRequest: null,
  metadata: JSON.stringify({ type: "agent" }),
};

describe("verifyApiKey", () => {
  it("maps an enabled key row to the valid payload", async () => {
    const program = verifyApiKeyEffect("kn_test_abc");
    const result = await Effect.runPromise(
      Effect.provide(program, databaseLayerMock(fakeDb({ select: [keyRow] }))),
    );
    expect(result?.valid).toBe(true);
    expect(result?.key.userId).toBe("user-1");
    expect(result?.key.permissions).toEqual({ board: ["read"] });
    expect(result?.key.metadata).toEqual({ type: "agent" });
  });

  it("returns null when no key matches", async () => {
    const result = await Effect.runPromise(
      Effect.provide(
        verifyApiKeyEffect("nope"),
        databaseLayerMock(fakeDb({ select: [] })),
      ),
    );
    expect(result).toBeNull();
  });

  it("maps malformed permission JSON to an empty map", async () => {
    const result = await Effect.runPromise(
      Effect.provide(
        verifyApiKeyEffect("kn_test_abc"),
        databaseLayerMock(
          fakeDb({ select: [{ ...keyRow, permissions: "not-json" }] }),
        ),
      ),
    );
    expect(result?.key.permissions).toEqual({});
  });

  it("falls back to userId when referenceId is missing", async () => {
    const result = await Effect.runPromise(
      Effect.provide(
        verifyApiKeyEffect("kn_test_abc"),
        databaseLayerMock(
          fakeDb({ select: [{ ...keyRow, referenceId: null }] }),
        ),
      ),
    );
    expect(result?.key.userId).toBe("legacy-user");
  });

  it("maps database failures to DatabaseError", async () => {
    const failure = await expectEffectFailure(
      Effect.provide(
        verifyApiKeyEffect("kn_test_abc"),
        databaseLayerMock({
          select: () => {
            throw new Error("boom");
          },
        }),
      ),
      "DatabaseError",
    );
    expect(failure).toBeInstanceOf(DatabaseError);
  });
});
