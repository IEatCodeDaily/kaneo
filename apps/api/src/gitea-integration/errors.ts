import { Data } from "effect";
import { BoardNotFoundError } from "../board/errors";

/**
 * Gitea-integration error model (see src/effect/README.md). One class per
 * domain concept; every instance carries the exact message the pre-migration
 * HTTPException carried so route responses stay byte-identical.
 * Board-not-found belongs to the board domain and is re-exported from there.
 */

export { BoardNotFoundError };

export class GiteaIntegrationNotFoundError extends Data.TaggedError(
  "GiteaIntegrationNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

export class GiteaIntegrationValidationError extends Data.TaggedError(
  "GiteaIntegrationValidationError",
)<{
  readonly message: string;
  readonly cause?: unknown;
}> {
  static status = 400;
}

export class GiteaIntegrationConflictError extends Data.TaggedError(
  "GiteaIntegrationConflictError",
)<{
  readonly message: string;
}> {
  static status = 409;
}

export class GiteaIntegrationUnauthorizedError extends Data.TaggedError(
  "GiteaIntegrationUnauthorizedError",
)<{
  readonly message: string;
}> {
  static status = 401;
}

export class GiteaIntegrationForbiddenError extends Data.TaggedError(
  "GiteaIntegrationForbiddenError",
)<{
  readonly message: string;
}> {
  static status = 403;
}

export class GiteaIntegrationOperationError extends Data.TaggedError(
  "GiteaIntegrationOperationError",
)<{
  readonly message?: string;
  /** Wrapped lower-level failure (gitea client/fetch rejections), for callers. */
  readonly cause?: unknown;
}> {
  static status = 500;
}
