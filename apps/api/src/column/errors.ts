import { Data } from "effect";

/**
 * Column (board status) error model (see src/effect/README.md).
 */

export class StatusNotFoundError extends Data.TaggedError(
  "StatusNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

export class StatusValidationError extends Data.TaggedError(
  "StatusValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}

export class StatusConflictError extends Data.TaggedError(
  "StatusConflictError",
)<{
  readonly message: string;
}> {
  static status = 409;
}

export class StatusOperationError extends Data.TaggedError(
  "StatusOperationError",
)<{
  readonly message: string;
}> {
  static status = 500;
}
