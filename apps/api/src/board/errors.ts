import { Data } from "effect";

/**
 * Board error model (see src/effect/README.md).
 */

export class BoardNotFoundError extends Data.TaggedError("BoardNotFoundError")<{
  readonly message: string;
}> {
  static status = 404;
}

export class BoardNotPublicError extends Data.TaggedError(
  "BoardNotPublicError",
)<{
  readonly message: string;
}> {
  static status = 403;
}

export class BoardOperationError extends Data.TaggedError(
  "BoardOperationError",
)<{
  readonly message: string;
}> {
  static status = 500;
}

export class BoardValidationError extends Data.TaggedError(
  "BoardValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}
