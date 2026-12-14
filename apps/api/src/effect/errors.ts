/**
 * Cross-cutting route-level error: request identity (userId) missing at a
 * handler that requires it. Carried per the error model in src/effect/README.md.
 */
import { Data } from "effect";

export class UnauthorizedError extends Data.TaggedError("UnauthorizedError")<{
  readonly message: string;
}> {
  static status = 401;
}
