import { Cause, Effect, Exit } from "effect";
import { describe, expect, it } from "vitest";
import {
  decodeAvatarUpload,
  decodeAvatarUploadEffect,
  normalizeAvatarMimeType,
  stripDataUrlPrefix,
} from "./avatar";

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("avatar decode parity", () => {
  it("accepts a real PNG payload", () => {
    const { mimeType } = decodeAvatarUpload({
      contentType: "image/png",
      data: PNG_BASE64,
    });
    expect(mimeType).toBe("image/png");
  });

  it("normalizes image/jpg to image/jpeg", () => {
    expect(normalizeAvatarMimeType(" IMAGE/JPG ")).toBe("image/jpeg");
  });

  it("strips data-url prefixes", () => {
    expect(stripDataUrlPrefix("data:image/png;base64,AAAA")).toBe("AAAA");
  });

  it("throws the exact unsupported-type message", () => {
    expect(() =>
      decodeAvatarUpload({ contentType: "image/gif", data: PNG_BASE64 }),
    ).toThrow("Unsupported image type. Upload a PNG, JPEG, or WebP image.");
  });

  it("throws the exact base64 message", () => {
    expect(() =>
      decodeAvatarUpload({ contentType: "image/png", data: "not!!base64" }),
    ).toThrow("Image data must be base64 encoded.");
  });

  it("throws the exact size message", () => {
    // 699052 base64 chars -> 524289 bytes, one over the 512KB cap
    const big = "A".repeat(699052);
    expect(() =>
      decodeAvatarUpload({ contentType: "image/png", data: big }),
    ).toThrow("Image exceeds the maximum avatar size of 512KB.");
  });

  it("throws the exact magic-bytes message", () => {
    expect(() =>
      decodeAvatarUpload({ contentType: "image/png", data: "AAAA" }),
    ).toThrow("Image data does not match the declared image/png type.");
  });

  it("decodeAvatarUploadEffect fails with the exact message on the typed channel", async () => {
    const failure = await Effect.runPromiseExit(
      decodeAvatarUploadEffect({ contentType: "image/gif", data: PNG_BASE64 }),
    );
    if (!Exit.isFailure(failure)) throw new Error("expected decode failure");
    const error = Cause.squash(failure.cause) as {
      _tag?: string;
      message?: string;
    };
    expect(error._tag).toBe("UserAvatarValidationError");
    expect(error.message).toBe(
      "Unsupported image type. Upload a PNG, JPEG, or WebP image.",
    );
  });

  it("decodeAvatarUploadEffect succeeds with the decoded payload", async () => {
    const { mimeType } = await Effect.runPromise(
      decodeAvatarUploadEffect({ contentType: "image/png", data: PNG_BASE64 }),
    );
    expect(mimeType).toBe("image/png");
  });
});
