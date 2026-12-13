import { Cause, Effect, Exit } from "effect";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/**
 * Hono bridge for Effect programs (see ./README.md). Maps a typed failure to
 * an `HTTPException` using the error class's `static status` (unknown tags
 * default to 500); the error's `message` wins when the error carries one,
 * otherwise the `_tag` names the failure.
 */
export function toHttpException(error: unknown): HTTPException {
  if (error instanceof HTTPException) return error;
  const status =
    (error as { constructor?: { status?: unknown } }).constructor?.status ??
    500;
  const message =
    error instanceof Error && error.message
      ? error.message
      : ((error as { _tag?: string })._tag ?? "Internal Server Error");
  const code =
    typeof status === "number" && status >= 400 && status <= 599
      ? status
      : 500;
  return new HTTPException(code as ContentfulStatusCode, {
    message,
  });
}

/**
 * Runs a route program and rejects with an `HTTPException` on failure, so
 * Hono's error handling works unchanged. Success values pass through.
 */
export async function runRoute<A, E>(program: Effect.Effect<A, E>): Promise<A> {
  const exit = await Effect.runPromiseExit(program);
  if (Exit.isFailure(exit)) throw toHttpException(Cause.squash(exit.cause));
  return exit.value;
}
