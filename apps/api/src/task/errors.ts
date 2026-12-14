import { Data } from "effect";

/**
 * Task-module error model (see src/effect/README.md). One class per domain
 * concept, not per function; every instance carries the exact message the
 * pre-migration HTTPException carried so route responses stay byte-identical.
 */

export class TaskNotFoundError extends Data.TaggedError("TaskNotFoundError")<{
  readonly message: string;
}> {
  static status = 404;
}

/** A task-module controller addressed a board that does not exist (404). */
export class BoardNotFoundError extends Data.TaggedError("BoardNotFoundError")<{
  readonly message: string;
}> {
  static status = 404;
}

export class TaskValidationError extends Data.TaggedError(
  "TaskValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}

export class TaskPermissionError extends Data.TaggedError(
  "TaskPermissionError",
)<{
  readonly message: string;
}> {
  static status = 403;
}

export class TaskOperationError extends Data.TaggedError("TaskOperationError")<{
  readonly message: string;
}> {
  static status = 500;
}
