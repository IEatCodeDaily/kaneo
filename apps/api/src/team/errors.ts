import { Data } from "effect";

/**
 * Team error model (see src/effect/README.md). Team CRUD itself lives in
 * Better Auth's organization plugin; these cover the sub-team endpoints.
 */

export class TeamNotFoundError extends Data.TaggedError("TeamNotFoundError")<{
  readonly message: string;
}> {
  static status = 404;
}

export class TeamParentNotFoundError extends Data.TaggedError(
  "TeamParentNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

export class TeamCycleError extends Data.TaggedError("TeamCycleError")<{
  readonly message: string;
}> {
  static status = 409;
}
