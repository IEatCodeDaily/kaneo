import { Data } from "effect";

/**
 * Milestone-module error model (see src/effect/README.md). One class per
 * domain concept; every instance carries the exact message the pre-migration
 * HTTPException carried so route responses stay byte-identical.
 */

export class MilestoneNotFoundError extends Data.TaggedError(
  "MilestoneNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

/** The task a milestone assignment addresses is missing or off-board (404). */
export class MilestoneTaskNotFoundError extends Data.TaggedError(
  "MilestoneTaskNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

export class MilestoneValidationError extends Data.TaggedError(
  "MilestoneValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}

export class MilestoneConflictError extends Data.TaggedError(
  "MilestoneConflictError",
)<{
  readonly message: string;
}> {
  static status = 409;
}
