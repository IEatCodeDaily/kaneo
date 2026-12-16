import { Data } from "effect";

export class FlagValidationError extends Data.TaggedError(
  "FlagValidationError",
)<{ readonly message: string }> {
  static status = 400;
}

export class BoardNotFoundError extends Data.TaggedError("BoardNotFoundError")<{
  readonly message: string;
}> {
  static status = 404;
}

export class FlagTypeNotFoundError extends Data.TaggedError(
  "FlagTypeNotFoundError",
)<{ readonly message: string }> {
  static status = 404;
}

export class TaskFlagNotFoundError extends Data.TaggedError(
  "TaskFlagNotFoundError",
)<{ readonly message: string }> {
  static status = 404;
}

export class FlagTypeBoardMismatchError extends Data.TaggedError(
  "FlagTypeBoardMismatchError",
)<{ readonly message: string }> {
  static status = 404;
}

export class FlagConflictError extends Data.TaggedError("FlagConflictError")<{
  readonly message: string;
}> {
  static status = 409;
}

export class FlagOperationError extends Data.TaggedError("FlagOperationError")<{
  readonly message: string;
}> {
  static status = 500;
}
