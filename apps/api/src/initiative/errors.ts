import { Data } from "effect";

/**
 * Initiative-module error model (see src/effect/README.md). One class per
 * domain concept; every instance carries the exact message the pre-migration
 * HTTPException carried so route responses stay byte-identical.
 */

export class InitiativeNotFoundError extends Data.TaggedError(
  "InitiativeNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

/** State conflicts: archived-parent edits, slug clashes, double links. */
export class InitiativeConflictError extends Data.TaggedError(
  "InitiativeConflictError",
)<{
  readonly message: string;
}> {
  static status = 409;
}

/** A linked resource (project/board/repo/table) the route addresses is missing. */
export class InitiativeResourceNotFoundError extends Data.TaggedError(
  "InitiativeResourceNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}
