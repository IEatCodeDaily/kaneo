import { Data } from "effect";

/**
 * Identity error model (see src/effect/README.md). The rename flows raise
 * these with the exact pre-migration messages; `static status` carries the
 * HTTP status the bridge maps to.
 */

export class IdentityValidationError extends Data.TaggedError(
  "IdentityValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}

export class IdentityNotFoundError extends Data.TaggedError(
  "IdentityNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

export class IdentityConflictError extends Data.TaggedError(
  "IdentityConflictError",
)<{
  readonly message: string;
}> {
  static status = 409;
}
