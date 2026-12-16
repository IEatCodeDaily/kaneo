import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decryptAiSecretEffect, encryptAiSecretEffect } from "./secrets";

/** AI provider keys: real crypto, stubbed env. */

const MISSING_KEY_MESSAGE =
  "AI_SECRET_ENCRYPTION_KEY (or AUTH_SECRET) is required to store an AI provider key";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("ai secrets parity", () => {
  beforeEach(() => {
    vi.stubEnv("AI_SECRET_ENCRYPTION_KEY", "dedicated-test-key");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("roundtrips a provider key with the dedicated encryption key", async () => {
    const encrypted = await Effect.runPromise(
      encryptAiSecretEffect("sk-provider-secret"),
    );
    expect(encrypted.startsWith("enc:v1:")).toBe(true);
    expect(encrypted).not.toContain("sk-provider-secret");
    expect(await Effect.runPromise(decryptAiSecretEffect(encrypted))).toBe(
      "sk-provider-secret",
    );
  });

  it("falls back to the notification key, then AUTH_SECRET", async () => {
    vi.stubEnv("NOTIFICATION_SECRET_ENCRYPTION_KEY", "notification-key");
    const viaNotification = await Effect.runPromise(
      encryptAiSecretEffect("secret-a"),
    );
    expect(
      await Effect.runPromise(decryptAiSecretEffect(viaNotification)),
    ).toBe("secret-a");

    vi.stubEnv("NOTIFICATION_SECRET_ENCRYPTION_KEY", "");
    vi.stubEnv("AUTH_SECRET", "auth-secret");
    const viaAuth = await Effect.runPromise(encryptAiSecretEffect("secret-b"));
    expect(await Effect.runPromise(decryptAiSecretEffect(viaAuth))).toBe(
      "secret-b",
    );
  });

  it("500s when no encryption key is configured", async () => {
    vi.stubEnv("AI_SECRET_ENCRYPTION_KEY", "");
    vi.stubEnv("NOTIFICATION_SECRET_ENCRYPTION_KEY", "");
    vi.stubEnv("AUTH_SECRET", "");
    const error = await failureOf(() =>
      Effect.runPromise(encryptAiSecretEffect("sk-provider-secret")),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe(MISSING_KEY_MESSAGE);
  });

  it("passes plaintext values through and maps null to null", async () => {
    expect(await Effect.runPromise(decryptAiSecretEffect("sk-plaintext"))).toBe(
      "sk-plaintext",
    );
    expect(await Effect.runPromise(decryptAiSecretEffect(null))).toBeNull();
    expect(
      await Effect.runPromise(decryptAiSecretEffect(undefined)),
    ).toBeNull();
    expect(await Effect.runPromise(decryptAiSecretEffect(""))).toBeNull();
  });

  it("maps an undecryptable payload to null instead of failing the surface", async () => {
    const otherKey = "enc:v1:aaaa.bbbb.cccc";
    expect(await Effect.runPromise(decryptAiSecretEffect(otherKey))).toBeNull();
    expect(
      await Effect.runPromise(decryptAiSecretEffect("enc:v1:only-one-part")),
    ).toBeNull();
  });
});
