import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { databaseLayerMock } from "../database/service";
import { fakeDb } from "../effect/test";
import {
  checkRegistrationAllowedEffect,
  hasPendingInvitationForEmailEffect,
} from "./check-registration-allowed";

const invitationRow = {
  id: "inv-1",
  email: "newbie@example.com",
  organizationId: "org-1",
  organizationName: "Acme",
  inviterName: "Ada",
  expiresAt: new Date(Date.now() + 60_000),
  status: "pending",
};

describe("checkRegistrationAllowedEffect", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("allows registration when it is not disabled", async () => {
    vi.stubEnv("DISABLE_REGISTRATION", "");
    const result = await Effect.runPromise(
      checkRegistrationAllowedEffect("newbie@example.com", undefined),
    );
    expect(result).toEqual({
      allowed: true,
      reason: "Registration is enabled",
    });
  });

  it("denies registration without an invitation when disabled", async () => {
    vi.stubEnv("DISABLE_REGISTRATION", "true");
    const result = await Effect.runPromise(
      checkRegistrationAllowedEffect(undefined, undefined),
    );
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe(
      "Registration is currently disabled. Please use a valid invitation link to create an account.",
    );
  });

  it("accepts a valid invitation id when disabled", async () => {
    vi.stubEnv("DISABLE_REGISTRATION", "true");
    const result = await Effect.runPromise(
      Effect.provide(
        checkRegistrationAllowedEffect(undefined, "inv-1"),
        databaseLayerMock(fakeDb({ select: [invitationRow] })),
      ),
    );
    expect(result.allowed).toBe(true);
    expect(result.reason).toBe("Valid invitation found");
    expect(result.invitation?.organizationName).toBe("Acme");
    expect(result.invitation?.inviterName).toBe("Ada");
  });

  it("denies when the invitation lookup comes up empty", async () => {
    vi.stubEnv("DISABLE_REGISTRATION", "true");
    const result = await Effect.runPromise(
      Effect.provide(
        checkRegistrationAllowedEffect("newbie@example.com", "inv-404"),
        databaseLayerMock(fakeDb({ select: [] })),
      ),
    );
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe(
      "Registration is currently disabled. You need a valid invitation to create an account.",
    );
  });
});

describe("hasPendingInvitationForEmailEffect", () => {
  it("reports a pending invitation", async () => {
    const pending = await Effect.runPromise(
      Effect.provide(
        hasPendingInvitationForEmailEffect("newbie@example.com"),
        databaseLayerMock(fakeDb({ select: [{ id: "inv-1" }] })),
      ),
    );
    const none = await Effect.runPromise(
      Effect.provide(
        hasPendingInvitationForEmailEffect("newbie@example.com"),
        databaseLayerMock(fakeDb({ select: [] })),
      ),
    );
    expect(pending).toBe(true);
    expect(none).toBe(false);
  });
});
