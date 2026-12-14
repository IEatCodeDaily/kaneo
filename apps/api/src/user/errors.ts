import { Data } from "effect";

/**
 * User error model (see src/effect/README.md). Avatar decode failures carry
 * the exact pre-migration messages from decodeAvatarUpload.
 */

export class UserAvatarValidationError extends Data.TaggedError(
  "UserAvatarValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}

/**
 * The upload route pre-migration mapped EVERY save failure to 400 with the
 * error's message; the store failure keeps that face.
 */
export class UserAvatarStoreError extends Data.TaggedError(
  "UserAvatarStoreError",
)<{
  readonly message: string;
}> {
  static status = 400;
}

/**
 * Raised by deleteAccountData before Better Auth removes the user row. The
 * Promise boundary converts it back to the Better Auth APIError("CONFLICT")
 * the hook contract expects.
 */
export class UserAccountDeletionConflictError extends Data.TaggedError(
  "UserAccountDeletionConflictError",
)<{
  readonly message: string;
}> {
  static status = 409;
}
