import { Data } from "effect";

/**
 * Organization error model (see src/effect/README.md).
 */

export class OrganizationNotFoundError extends Data.TaggedError(
  "OrganizationNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}
