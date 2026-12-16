import { and, eq } from "drizzle-orm";
import { Effect, Result } from "effect";
import { integrationTable } from "../../database/schema";
import { Database } from "../../database/service";
import {
  type GitHubConfig,
  validateGitHubConfig,
} from "../../plugins/github/config";
import {
  GitHubIntegrationOperationError,
  GitHubIntegrationValidationError,
} from "../errors";
import { getGithubIntegrationEffect } from "./get-github-integration";

export const updateGithubIntegrationEffect = Effect.fn(
  "githubIntegration.update",
)(function* ({
  boardId,
  isActive,
  commentTaskLinkOnGitHubIssue,
}: {
  boardId: string;
  isActive?: boolean;
  commentTaskLinkOnGitHubIssue?: boolean;
}) {
  const database = yield* Database;
  const row = yield* database.query((db) =>
    db.query.integrationTable.findFirst({
      where: and(
        eq(integrationTable.boardId, boardId),
        eq(integrationTable.type, "github"),
      ),
    }),
  );

  // Pre-migration this answered `c.json({ error }, 404)` as a RESPONSE, not a
  // throw — the core reports it as failure-as-data and the route maps it.
  if (!row) {
    return { ok: false as const };
  }

  const configResult = yield* Effect.result(
    Effect.try({
      try: () => JSON.parse(row.config) as GitHubConfig,
      catch: (cause) =>
        new GitHubIntegrationOperationError({
          message: "Invalid integration config",
          cause,
        }),
    }),
  );
  if (Result.isFailure(configResult)) {
    return yield* configResult.failure;
  }
  let config = configResult.success;

  if (commentTaskLinkOnGitHubIssue !== undefined) {
    config = {
      ...config,
      commentTaskLinkOnGitHubIssue,
    };
  }

  const validation = yield* Effect.promise(() =>
    Promise.resolve(validateGitHubConfig(config)),
  );
  if (!validation.valid) {
    return yield* new GitHubIntegrationValidationError({
      message: validation.errors?.join(", ") ?? "Invalid config",
    });
  }

  yield* database.query((db) =>
    db
      .update(integrationTable)
      .set({
        config: JSON.stringify(config),
        isActive: isActive !== undefined ? isActive : (row.isActive ?? true),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(integrationTable.boardId, boardId),
          eq(integrationTable.type, "github"),
        ),
      ),
  );

  const updated = yield* getGithubIntegrationEffect(boardId);
  return { ok: true as const, updated };
});

/** Promise boundary (same signature as before the migration). */
const updateGithubIntegration = (input: {
  boardId: string;
  isActive?: boolean;
  commentTaskLinkOnGitHubIssue?: boolean;
}) => Effect.runPromise(updateGithubIntegrationEffect(input));

export default updateGithubIntegration;
