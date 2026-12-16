import { Data } from "effect";
import { BoardNotFoundError } from "../board/errors";

/**
 * GitHub-integration error model (see src/effect/README.md). One class per
 * domain concept; every instance carries the exact message the pre-migration
 * HTTPException carried so route responses stay byte-identical.
 * Board-not-found belongs to the board domain and is re-exported from there.
 */

export { BoardNotFoundError };

export class GitHubIntegrationNotFoundError extends Data.TaggedError(
  "GitHubIntegrationNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

export class GitHubIntegrationValidationError extends Data.TaggedError(
  "GitHubIntegrationValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}

export class GitHubIntegrationConflictError extends Data.TaggedError(
  "GitHubIntegrationConflictError",
)<{
  readonly message: string;
}> {
  static status = 409;
}

export class GitHubIntegrationOperationError extends Data.TaggedError(
  "GitHubIntegrationOperationError",
)<{
  readonly message?: string;
  /** Wrapped lower-level failure (octokit rejections), for callers. */
  readonly cause?: unknown;
}> {
  static status = 500;
}
