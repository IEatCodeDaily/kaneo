import { Data } from "effect";

/**
 * Generic-webhook-integration error model (see src/effect/README.md).
 */

export class GenericWebhookNotFoundError extends Data.TaggedError(
  "GenericWebhookNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

export class GenericWebhookValidationError extends Data.TaggedError(
  "GenericWebhookValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}
