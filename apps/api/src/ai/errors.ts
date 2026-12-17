import { Data } from "effect";

/**
 * AI-module error model (see src/effect/README.md). One class per domain
 * concept; every instance carries the exact message the pre-migration
 * HTTPException carried so route responses stay byte-identical.
 */

export class AiValidationError extends Data.TaggedError("AiValidationError")<{
  readonly message: string;
}> {
  static status = 400;
}

export class AiForbiddenError extends Data.TaggedError("AiForbiddenError")<{
  readonly message: string;
}> {
  static status = 403;
}

export class AiNotFoundError extends Data.TaggedError("AiNotFoundError")<{
  readonly message: string;
}> {
  static status = 404;
}

export class AiProviderError extends Data.TaggedError("AiProviderError")<{
  readonly message: string;
}> {
  static status = 502;
}

export class AiUnavailableError extends Data.TaggedError("AiUnavailableError")<{
  readonly message: string;
}> {
  static status = 503;
}
