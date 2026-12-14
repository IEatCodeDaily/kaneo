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
  readonly message: string;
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

/** The task↔repo-item link addressed by the request is missing (404). */
export class RepoItemLinkNotFoundError extends Data.TaggedError(
  "RepoItemLinkNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

/** The instance's GitHub App is missing or not installed on the owner (422). */
export class GitHubAppError extends Data.TaggedError("GitHubAppError")<{
  readonly message: string;
}> {
  static status = 422;
}
