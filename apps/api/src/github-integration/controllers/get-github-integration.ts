import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { integrationTable } from "../../database/schema";
import { Database } from "../../database/service";
import {
  defaultGitHubConfig,
  type GitHubConfig,
} from "../../plugins/github/config";
import { GitHubIntegrationOperationError } from "../errors";

function toResponse(
  integration: typeof integrationTable.$inferSelect,
): ReturnType<typeof shapeIntegration> {
  const config = JSON.parse(integration.config) as GitHubConfig;
  return shapeIntegration(integration, config);
}

function shapeIntegration(
  integration: typeof integrationTable.$inferSelect,
  config: GitHubConfig,
) {
  return {
    id: integration.id,
    boardId: integration.boardId,
    repositoryOwner: config.repositoryOwner,
    repositoryName: config.repositoryName,
    installationId: config.installationId,
    branchPattern: config.branchPattern || defaultGitHubConfig.branchPattern,
    commentTaskLinkOnGitHubIssue: config.commentTaskLinkOnGitHubIssue !== false,
    isActive: integration.isActive,
    createdAt: integration.createdAt,
    updatedAt: integration.updatedAt,
  };
}

export const getGithubIntegrationEffect = Effect.fn("githubIntegration.get")(
  function* (boardId: string) {
    const database = yield* Database;
    const integration = yield* database.query((db) =>
      db.query.integrationTable.findFirst({
        where: and(
          eq(integrationTable.boardId, boardId),
          eq(integrationTable.type, "github"),
        ),
      }),
    );

    if (!integration) {
      return null;
    }

    return yield* Effect.try({
      try: () => toResponse(integration),
      catch: (cause) =>
        new GitHubIntegrationOperationError({
          message:
            cause instanceof Error
              ? cause.message
              : "Invalid integration config",
          cause,
        }),
    });
  },
);

/** Promise boundary (same signature as before the migration). */
const getGithubIntegration = (boardId: string) =>
  Effect.runPromise(getGithubIntegrationEffect(boardId));

export default getGithubIntegration;
