import { Data } from "effect";

export class TimeEntryOperationError extends Data.TaggedError(
  "TimeEntryOperationError",
)<{ readonly message: string }> {
  static status = 500;
}

export class TimeEntryNotFoundError extends Data.TaggedError(
  "TimeEntryNotFoundError",
)<{ readonly message: string }> {
  static status = 404;
}

export class TimeEntryValidationError extends Data.TaggedError(
  "TimeEntryValidationError",
)<{ readonly message: string }> {
  static status = 400;
}
