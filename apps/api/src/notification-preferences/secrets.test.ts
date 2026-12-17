import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decryptSecret,
  decryptSecretEffect,
  encryptSecret,
  encryptSecretEffect,
} from "./secrets";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("notification secrets", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("round-trips a secret through encrypt and decrypt", () => {
    vi.stubEnv("NOTIFICATION_SECRET_ENCRYPTION_KEY", "test-encryption-key");
    const encrypted = encryptSecret("s3cret-value");
    expect(encrypted).toMatch(/^enc:v1:/);
    expect(decryptSecret(encrypted)).toBe("s3cret-value");
  });

  it("passes non-encrypted values through decrypt unchanged", () => {
    expect(decryptSecret("plain-value")).toBe("plain-value");
    expect(decryptSecret(null)).toBeNull();
    expect(decryptSecret(undefined)).toBeUndefined();
  });

  it("passes null and undefined through encrypt unchanged", () => {
    vi.stubEnv("NOTIFICATION_SECRET_ENCRYPTION_KEY", "test-encryption-key");
    expect(encryptSecret(null)).toBeNull();
    expect(encryptSecret(undefined)).toBeUndefined();
  });

  it("returns an already-valid encrypted value unchanged", () => {
    vi.stubEnv("NOTIFICATION_SECRET_ENCRYPTION_KEY", "test-encryption-key");
    const encrypted = encryptSecret("s3cret-value");
    expect(encryptSecret(encrypted)).toBe(encrypted);
  });

  it("fails the encrypt twin with a 500 when the encryption key is missing", async () => {
    vi.stubEnv("NOTIFICATION_SECRET_ENCRYPTION_KEY", "");
    const error = await failureOf(() =>
      Effect.runPromise(encryptSecretEffect("s3cret-value")),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe(
      "NOTIFICATION_SECRET_ENCRYPTION_KEY is required to store encrypted notification secrets",
    );
  });

  it("fails the decrypt twin with a 500 on a malformed payload", async () => {
    vi.stubEnv("NOTIFICATION_SECRET_ENCRYPTION_KEY", "test-encryption-key");
    const error = await failureOf(() =>
      Effect.runPromise(decryptSecretEffect("enc:v1:notenoughparts")),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe(
      "Invalid encrypted notification secret payload",
    );
  });

  it("fails the decrypt twin with a 500 on a tampered payload", async () => {
    vi.stubEnv("NOTIFICATION_SECRET_ENCRYPTION_KEY", "test-encryption-key");
    const encrypted = encryptSecret("s3cret-value");
    const tampered = `${encrypted}tamper`;
    const error = await failureOf(() =>
      Effect.runPromise(decryptSecretEffect(tampered)),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to decrypt notification secret");
  });
});
