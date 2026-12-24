import * as Sentry from "@sentry/bun";
import type { Context } from "./context";
import { HTTPException } from "./http-exception";
import { wireJson } from "./effect/http/wire";
import { toHttpException } from "./effect/route";

/**
 * Central error handler (used by createApp's app.onError and by the plain
 * fetch path in app-fetch.ts, which has no Hono Context).
 *
 * Branch order matters:
 * 1. `HTTPException` passthrough — pre-migration behavior, unchanged.
 * 2. Tagged Effect errors: migrated controllers reject with typed errors that
 *    are NOT HTTPExceptions. Unmigrated Hono routes (ai/, webhooks, cron)
 *    call those controllers across Promise boundaries, so the rejection lands
 *    here. A numeric `static status` on the error class maps through
 *    `toHttpException`, preserving the pre-migration HTTP status instead of
 *    flattening to 500 (KFL-429 cross-family review B1). Status >= 500 is a
 *    real failure and still captures to Sentry; < 500 is expected and silent.
 * 3. Anything else: 500 JSON + Sentry (unchanged).
 */
export function handleAppError(err: unknown, _c?: Context): Response {
  if (err instanceof HTTPException) {
    // expected errors (401/404/...) are not reported; real failures are
    if (err.status >= 500) {
      Sentry.captureException(err);
    }
    return err.getResponse();
  }

  const taggedStatus = (err as { constructor?: { status?: unknown } })
    .constructor?.status;
  if (typeof taggedStatus === "number") {
    const response = toHttpException(err).getResponse();
    if (taggedStatus >= 500) {
      Sentry.captureException(err);
    }
    return response;
  }

  console.error("[unhandled error]", err);
  Sentry.captureException(err);
  return wireJson(
    {
      message: "Internal Server Error",
      error: err instanceof Error ? err.message : String(err),
    },
    500,
  );
}
