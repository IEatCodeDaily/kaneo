import { Data } from "effect";

/**
 * GitHub-delegation error model (see src/effect/README.md).
 */

export class DelegationUnauthorizedError extends Data.TaggedError(
  "DelegationUnauthorizedError",
)<{
  readonly message: string;
}> {
  static status = 401;
}

export class DelegationNotRefreshableError extends Data.TaggedError(
  "DelegationNotRefreshableError",
)<{
  readonly message: string;
}> {
  static status = 409;
}

export class DelegationOperationError extends Data.TaggedError(
  "DelegationOperationError",
)<{
  readonly message?: string;
  /** Wrapped lower-level failure (GitHub API rejections), for callers. */
  readonly cause?: unknown;
}> {
  static status = 502;
}
