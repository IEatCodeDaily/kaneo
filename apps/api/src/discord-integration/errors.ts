import { Data } from "effect";

/**
 * Discord-integration error model (see src/effect/README.md).
 */

export class DiscordIntegrationNotFoundError extends Data.TaggedError(
  "DiscordIntegrationNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

export class DiscordIntegrationValidationError extends Data.TaggedError(
  "DiscordIntegrationValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}
