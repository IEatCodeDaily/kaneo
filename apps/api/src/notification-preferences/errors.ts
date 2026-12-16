import { Data } from "effect";

export class NotificationValidationError extends Data.TaggedError(
  "NotificationValidationError",
)<{ readonly message: string }> {
  static status = 400;
}

export class NotificationMembershipError extends Data.TaggedError(
  "NotificationMembershipError",
)<{ readonly message: string }> {
  static status = 403;
}

export class NotificationRuleNotFoundError extends Data.TaggedError(
  "NotificationRuleNotFoundError",
)<{ readonly message: string }> {
  static status = 404;
}

export class NotificationOperationError extends Data.TaggedError(
  "NotificationOperationError",
)<{ readonly message: string }> {
  static status = 500;
}
