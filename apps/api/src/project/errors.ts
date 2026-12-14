import { Data } from "effect";

/**
 * Project-module error model (see src/effect/README.md). One class per
 * domain concept; every instance carries the exact message the pre-migration
 * HTTPException carried so route responses stay byte-identical.
 */

export class ProjectNotFoundError extends Data.TaggedError(
  "ProjectNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

export class ProjectValidationError extends Data.TaggedError(
  "ProjectValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}

export class ProjectOperationError extends Data.TaggedError(
  "ProjectOperationError",
)<{
  readonly message: string;
}> {
  static status = 500;
}
