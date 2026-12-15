import { Data } from "effect";

/**
 * oidc-team-sync error model (see src/effect/README.md). The 404/403 route
 * guards stay plain Hono middleware per the carve-out.
 */

export class OidcTeamSyncValidationError extends Data.TaggedError(
  "OidcTeamSyncValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}
