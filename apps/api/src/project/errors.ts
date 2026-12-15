import { Data } from "effect";

/**
 * Project-module error model (see src/effect/README.md). One class per
 * domain concept; every instance carries the exact message the pre-migration
 * HTTPException carried so route responses stay byte-identical.
 */

export class ProjectNotFoundError extends Data.TaggedError(
  "ProjectNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

export class ProjectValidationError extends Data.TaggedError(
  "ProjectValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}

export class ProjectOperationError extends Data.TaggedError(
  "ProjectOperationError",
)<{
  readonly message: string;
}> {
  static status = 500;
}

export class ProjectConflictError extends Data.TaggedError(
  "ProjectConflictError",
)<{
  readonly message: string;
}> {
  static status = 409;
}

/** The task a ticket-scoping call addresses is missing or off-board (404). */
export class ProjectTaskNotFoundError extends Data.TaggedError(
  "ProjectTaskNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

/** The Project Ticket membership row being mutated is missing (404). */
export class ProjectMembershipNotFoundError extends Data.TaggedError(
  "ProjectMembershipNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

/** The linked Resource (board/repo/table) is missing in-org (404). */
export class ProjectResourceNotFoundError extends Data.TaggedError(
  "ProjectResourceNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

/** The Project↔Resource link row is missing or not viewable (404). */
export class ProjectResourceLinkNotFoundError extends Data.TaggedError(
  "ProjectResourceLinkNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}
