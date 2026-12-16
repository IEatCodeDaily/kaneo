import { Data } from "effect";

/**
 * Slack-integration error model (see src/effect/README.md).
 */

export class SlackIntegrationNotFoundError extends Data.TaggedError(
  "SlackIntegrationNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

export class SlackIntegrationValidationError extends Data.TaggedError(
  "SlackIntegrationValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}
