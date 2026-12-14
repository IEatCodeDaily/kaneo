import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { verifyTurnstileEffect } from "./verify-turnstile";

function fetchJson(payload: unknown): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
}

function fetchFailing(): typeof fetch {
  return (async () => {
    throw new Error("network down");
  }) as unknown as typeof fetch;
}

describe("verifyTurnstileEffect", () => {
  it("passes when no secret is configured", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    const result = await Effect.runPromise(
      verifyTurnstileEffect("token", null),
    );
    expect(result).toEqual({ ok: true });
    vi.unstubAllEnvs();
  });

  it("rejects a missing token when a secret is configured", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "site-secret");
    const result = await Effect.runPromise(
      verifyTurnstileEffect(null, null, {
        fetchImpl: fetchJson({ success: true }),
      }),
    );
    expect(result).toEqual({ ok: false, reason: "Captcha token missing." });
    vi.unstubAllEnvs();
  });

  it("passes a successful siteverify response", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "site-secret");
    let requestedBody: string | undefined;
    const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
      requestedBody = String(init?.body);
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }) as unknown as typeof fetch;
    const result = await Effect.runPromise(
      verifyTurnstileEffect("good-token", "203.0.113.9", { fetchImpl }),
    );
    expect(result).toEqual({ ok: true });
    expect(requestedBody).toContain("response=good-token");
    expect(requestedBody).toContain("remoteip=203.0.113.9");
    vi.unstubAllEnvs();
  });

  it("maps error codes into the failure reason", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "site-secret");
    const result = await Effect.runPromise(
      verifyTurnstileEffect("bad-token", null, {
        fetchImpl: fetchJson({
          success: false,
          "error-codes": ["invalid-input-response"],
        }),
      }),
    );
    expect(result).toEqual({
      ok: false,
      reason: "Captcha verification failed (invalid-input-response).",
    });
    vi.unstubAllEnvs();
  });

  it("degrades to a failure when the request itself fails", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "site-secret");
    const result = await Effect.runPromise(
      verifyTurnstileEffect("token", null, { fetchImpl: fetchFailing() }),
    );
    expect(result).toEqual({
      ok: false,
      reason: "Captcha verification failed.",
    });
    vi.unstubAllEnvs();
  });
});
