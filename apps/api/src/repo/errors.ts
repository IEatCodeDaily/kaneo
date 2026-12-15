import { Data } from "effect";

/**
 * Repo-module error model (see src/effect/README.md). One class per
 * domain concept; every instance carries the exact message the pre-migration
 * HTTPException carried so route responses stay byte-identical.
 */

export class RepoNotFoundError extends Data.TaggedError("RepoNotFoundError")<{
  readonly message: string;
}> {
  static status = 404;
}

export class RepoValidationError extends Data.TaggedError(
  "RepoValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}

export class RepoOperationError extends Data.TaggedError("RepoOperationError")<{
  readonly message?: string;
  /** Wrapped lower-level failure (octokit/driver rejections), for callers. */
  readonly cause?: unknown;
}> {
  static status = 500;
}

export class RepoConflictError extends Data.TaggedError("RepoConflictError")<{
  readonly message: string;
}> {
  static status = 409;
}

/** The organization-level Repos product is turned off (404, no leak). */
export class ReposDisabledError extends Data.TaggedError("ReposDisabledError")<{
  readonly message: string;
}> {
  static status = 404;
}

/** The mirrored issue/pull-request row addressed by repo + number is missing (404). */
export class RepoItemNotFoundError extends Data.TaggedError(
  "RepoItemNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

/** A repo file exceeds the display size cap (413). */
export class RepoContentTooLargeError extends Data.TaggedError(
  "RepoContentTooLargeError",
)<{
  readonly message: string;
}> {
  static status = 413;
}

/** The member lacks the GitHub identity/permission the action needs (403). */
export class RepoPermissionError extends Data.TaggedError(
  "RepoPermissionError",
)<{
  readonly message: string;
}> {
  static status = 403;
}

/** The task↔repo-item link addressed by the request is missing (404). */
export class RepoItemLinkNotFoundError extends Data.TaggedError(
  "RepoItemLinkNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

/** The remote item was created but the local mirror/link follow-up failed (502). */
export class RepoSyncError extends Data.TaggedError("RepoSyncError")<{
  readonly message: string;
}> {
  static status = 502;
}

/** The instance's GitHub App is missing or not installed on the owner (422). */
export class GitHubAppError extends Data.TaggedError("GitHubAppError")<{
  readonly message: string;
}> {
  static status = 422;
}
