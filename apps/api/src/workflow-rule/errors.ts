import { Data } from "effect";

/**
 * Workflow-rule-module error model (see src/effect/README.md). One class per
 * domain concept; every instance carries the exact message the pre-migration
 * HTTPException carried so route responses stay byte-identical.
 */

export class WorkflowRuleNotFoundError extends Data.TaggedError(
  "WorkflowRuleNotFoundError",
)<{
  readonly message: string;
}> {
  static status = 404;
}

export class WorkflowRuleValidationError extends Data.TaggedError(
  "WorkflowRuleValidationError",
)<{
  readonly message: string;
}> {
  static status = 400;
}

export class WorkflowRuleOperationError extends Data.TaggedError(
  "WorkflowRuleOperationError",
)<{
  readonly message: string;
}> {
  static status = 500;
}
