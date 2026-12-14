import { Data } from "effect";

/**
 * Task-relation error model (see src/effect/README.md). Task-lookup failures
 * reuse the task module's `TaskNotFoundError` with their own message.
 */

export class TaskRelationNotFoundError extends Data.TaggedError(
  "TaskRelationNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

export class TaskRelationValidationError extends Data.TaggedError(
  "TaskRelationValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}

export class TaskRelationConflictError extends Data.TaggedError(
  "TaskRelationConflictError",
)<{
  readonly message: string;
}> {
  static status = 409;
}

export class TaskRelationOperationError extends Data.TaggedError(
  "TaskRelationOperationError",
)<{
  readonly message: string;
}> {
  static status = 500;
}
