import { Data, Effect } from "effect";

const TURNSTILE_VERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export type TurnstileResult = { ok: true } | { ok: false; reason: string };

/** Never escapes: the request failure degrades to a `{ ok: false }` result. */
class TurnstileRequestError extends Data.TaggedError("TurnstileRequestError")<{
  readonly cause: unknown;
}> {}

export type TurnstileVerifyOptions = {
  /** Injected for tests; defaults to the platform fetch. */
  fetchImpl?: typeof fetch;
};

// Verifies a Cloudflare Turnstile token against the siteverify endpoint.
// Returns { ok: true } when the token is valid OR when no secret is configured
// (self-hosted instances opt out by leaving TURNSTILE_SECRET_KEY unset).
export const verifyTurnstileEffect = Effect.fn("verifyTurnstile")(function* (
  token: string | null | undefined,
  remoteIp?: string | null,
  options: TurnstileVerifyOptions = {},
): Effect.fn.Return<TurnstileResult> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    return { ok: true };
  }
  if (!token) {
    return { ok: false, reason: "Captcha token missing." };
  }

  const body = new URLSearchParams();
  body.set("secret", secret);
  body.set("response", token);
  if (remoteIp) {
    body.set("remoteip", remoteIp);
  }

  return yield* Effect.tryPromise({
    try: async (): Promise<TurnstileResult> => {
      const doFetch = options.fetchImpl ?? fetch;
      const res = await doFetch(TURNSTILE_VERIFY_URL, {
        method: "POST",
        body,
      });
      const data = (await res.json()) as {
        success?: boolean;
        "error-codes"?: string[];
      };
      if (data.success === true) {
        return { ok: true };
      }
      const errorCodes = data["error-codes"]?.join(",") ?? "unknown";
      return {
        ok: false,
        reason: `Captcha verification failed (${errorCodes}).`,
      };
    },
    catch: (cause) => new TurnstileRequestError({ cause }),
  }).pipe(
    Effect.catchTag("TurnstileRequestError", (error) => {
      console.error("Turnstile verification request failed", error.cause);
      return Effect.succeed<{ ok: false; reason: string }>({
        ok: false,
        reason: "Captcha verification failed.",
      });
    }),
  );
});

/** Promise boundary for unmigrated callers (same signature as before). */
export async function verifyTurnstile(
  token: string | null | undefined,
  remoteIp?: string | null,
  options: TurnstileVerifyOptions = {},
): Promise<TurnstileResult> {
  return Effect.runPromise(verifyTurnstileEffect(token, remoteIp, options));
}
