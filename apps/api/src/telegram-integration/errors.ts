import { Data } from "effect";

/**
 * Telegram-integration error model (see src/effect/README.md).
 */

export class TelegramIntegrationNotFoundError extends Data.TaggedError(
  "TelegramIntegrationNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

export class TelegramIntegrationValidationError extends Data.TaggedError(
  "TelegramIntegrationValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}

export class TelegramIntegrationOperationError extends Data.TaggedError(
  "TelegramIntegrationOperationError",
)<{
  readonly message: string;
}> {
  static status = 500;
}
