import { Data } from "effect";

/**
 * organization-github error model (see src/effect/README.md).
 */

export class GithubAppNotConfiguredError extends Data.TaggedError(
  "GithubAppNotConfiguredError",
)<{
  readonly message: string;
}> {
  static status = 503;
}

export class GithubInstallationNoAccountError extends Data.TaggedError(
  "GithubInstallationNoAccountError",
)<{
  readonly message: string;
}> {
  static status = 400;
}

export class GithubInstallationForbiddenError extends Data.TaggedError(
  "GithubInstallationForbiddenError",
)<{
  readonly message: string;
}> {
  static status = 403;
}

/**
 * Wrap delegation/octokit rejections; the 500 status keeps the pre-migration
 * face (the body maps to the plain-text HTTPException face — see PR deltas).
 */
export class GithubInstallationListError extends Data.TaggedError(
  "GithubInstallationListError",
)<{
  readonly message: string;
  readonly cause?: unknown;
}> {
  static status = 500;
}
