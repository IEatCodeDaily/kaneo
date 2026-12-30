import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context";
import { databaseLayerMock } from "../database/service";
import { fakeDb } from "../effect/test";
import { isInstanceAdminEffect } from "./is-instance-admin";

function context(values: Record<string, unknown>): Context {
  return {
    get: (key: string) => values[key],
  } as unknown as Context;
}

describe("isInstanceAdminEffect", () => {
  it("short-circuits on the context role", async () => {
    const admin = await Effect.runPromise(
      isInstanceAdminEffect(context({ user: { role: "admin" } })),
    );
    const member = await Effect.runPromise(
      isInstanceAdminEffect(context({ user: { role: "member" } })),
    );
    expect(admin).toBe(true);
    expect(member).toBe(false);
  });

  it("returns false without a userId", async () => {
    const result = await Effect.runPromise(
      isInstanceAdminEffect(context({ user: null })),
    );
    expect(result).toBe(false);
  });

  it("looks the role up when the context has none", async () => {
    const asAdmin = await Effect.runPromise(
      Effect.provide(
        isInstanceAdminEffect(context({ user: null, userId: "u1" })),
        databaseLayerMock(fakeDb({ select: [{ role: "admin" }] })),
      ),
    );
    const asMember = await Effect.runPromise(
      Effect.provide(
        isInstanceAdminEffect(context({ user: null, userId: "u1" })),
        databaseLayerMock(fakeDb({ select: [{ role: "member" }] })),
      ),
    );
    const missing = await Effect.runPromise(
      Effect.provide(
        isInstanceAdminEffect(context({ user: null, userId: "u1" })),
        databaseLayerMock(fakeDb({ select: [] })),
      ),
    );
    expect(asAdmin).toBe(true);
    expect(asMember).toBe(false);
    expect(missing).toBe(false);
  });
});
