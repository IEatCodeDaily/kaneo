import { Data } from "effect";

/**
 * Label error model (see src/effect/README.md). Task-lookup failures reuse
 * the task module's `TaskNotFoundError`.
 */

export class LabelNotFoundError extends Data.TaggedError("LabelNotFoundError")<{
  readonly message: string;
}> {
  static status = 404;
}

export class LabelValidationError extends Data.TaggedError(
  "LabelValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}

export class LabelOperationError extends Data.TaggedError(
  "LabelOperationError",
)<{
  readonly message: string;
}> {
  static status = 500;
}

/**
 * Legacy guard from create-label's insert/fallback race. Pre-migration this
 * surfaced as a bare `Error` (Hono's generic 500 envelope); it is now typed.
 */
export class LabelResolutionError extends Data.TaggedError(
  "LabelResolutionError",
)<{
  readonly message: string;
}> {
  static status = 500;
}
