import { Data } from "effect";

export class NotificationNotFoundError extends Data.TaggedError(
  "NotificationNotFoundError",
)<{ readonly message: string }> {
  static status = 404;
}
