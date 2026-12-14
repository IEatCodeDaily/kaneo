import { Data } from "effect";

/**
 * External-link-module error model (see src/effect/README.md). One class per
 * domain concept; every instance carries the exact message the pre-migration
 * HTTPException carried so route responses stay byte-identical.
 */

export class ExternalLinkNotFoundError extends Data.TaggedError(
  "ExternalLinkNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

export class ExternalLinkValidationError extends Data.TaggedError(
  "ExternalLinkValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}
