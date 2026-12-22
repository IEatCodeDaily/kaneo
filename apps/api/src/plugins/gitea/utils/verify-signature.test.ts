import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyGiteaSignature } from "./verify-signature";

const secret = "gitea-webhook-secret";
// Deliberately non-canonical JSON: the HMAC is over the raw bytes the provider
// sent, so any re-serialisation must fail verification.
const payload =
  '{ "repository": {"name": "widgets", "owner": {"login": "acme"}}, "n": 1.0 }';
const sign = (body: string, key = secret) =>
  createHmac("sha256", key).update(body).digest("hex");

describe("verifyGiteaSignature", () => {
  it("accepts the hex digest of the exact payload bytes", () => {
    expect(verifyGiteaSignature(payload, secret, sign(payload))).toBe(true);
  });

  it("accepts the sha256= prefixed form and surrounding whitespace", () => {
    expect(
      verifyGiteaSignature(payload, secret, `sha256=${sign(payload)}`),
    ).toBe(true);
    expect(
      verifyGiteaSignature(payload, secret, `SHA256=${sign(payload)}`),
    ).toBe(true);
    expect(verifyGiteaSignature(payload, secret, `  ${sign(payload)}  `)).toBe(
      true,
    );
  });

  it("refuses a signature made over re-serialised JSON, not the raw body", () => {
    const reserialised = JSON.stringify(JSON.parse(payload), null, 2);
    expect(reserialised).not.toBe(payload);
    expect(verifyGiteaSignature(payload, secret, sign(reserialised))).toBe(
      false,
    );
  });

  it("refuses a wrong secret, a flipped hex digit, a truncation and missing inputs", () => {
    const good = sign(payload);
    const flipped = (good[0] === "0" ? "1" : "0") + good.slice(1);

    expect(verifyGiteaSignature(payload, secret, sign(payload, "other"))).toBe(
      false,
    );
    expect(verifyGiteaSignature(payload, secret, flipped)).toBe(false);
    expect(verifyGiteaSignature(payload, secret, good.slice(0, 32))).toBe(
      false,
    );
    expect(verifyGiteaSignature(payload, secret, "not-hex")).toBe(false);
    expect(verifyGiteaSignature(payload, secret, undefined)).toBe(false);
    expect(verifyGiteaSignature(payload, secret, "")).toBe(false);
    expect(verifyGiteaSignature(payload, "", good)).toBe(false);
  });
});
