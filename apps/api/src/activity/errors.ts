import { Data } from "effect";

export class ActivityOperationError extends Data.TaggedError(
  "ActivityOperationError",
)<{ readonly message: string }> {
  static status = 500;
}

export class CommentNotFoundError extends Data.TaggedError(
  "CommentNotFoundError",
)<{ readonly message: string }> {
  static status = 404;
}
