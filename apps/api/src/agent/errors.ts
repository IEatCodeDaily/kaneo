import { Data } from "effect";

export class AgentValidationError extends Data.TaggedError(
  "AgentValidationError",
)<{ readonly message: string }> {
  static status = 400;
}

export class AgentNotFoundError extends Data.TaggedError("AgentNotFoundError")<{
  readonly message: string;
}> {
  static status = 404;
}

export class AgentForbiddenError extends Data.TaggedError(
  "AgentForbiddenError",
)<{ readonly message: string }> {
  static status = 403;
}
