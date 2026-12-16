import { and, eq } from "drizzle-orm";
import { Effect, Result } from "effect";
import { integrationTable } from "../../database/schema";
import { Database } from "../../database/service";
import {
  defaultGiteaConfig,
  type GiteaConfig,
} from "../../plugins/gitea/config";
import { normalizeApiServerUrl } from "../../utils/openapi-spec";
import { GiteaIntegrationOperationError } from "../errors";

function maskToken(token: string): string {
  if (token.length <= 8) {
    return "••••••••";
  }
  return `${token.slice(0, 4)}••••••${token.slice(-4)}`;
}

export const getGiteaIntegrationEffect = Effect.fn("giteaIntegration.get")(
  function* (boardId: string, includeWebhookSecret = false) {
    const database = yield* Database;
    const integration = yield* database.query((db) =>
      db.query.integrationTable.findFirst({
        where: and(
          eq(integrationTable.boardId, boardId),
          eq(integrationTable.type, "gitea"),
        ),
      }),
    );

    if (!integration) {
      return null;
    }

    const configResult = yield* Effect.result(
      Effect.try({
        try: () => JSON.parse(integration.config) as GiteaConfig,
        catch: (cause) => new GiteaIntegrationOperationError({ cause }),
      }),
    );
    if (Result.isFailure(configResult)) {
      return yield* configResult.failure;
    }
    const config = configResult.success;

    const apiBase = normalizeApiServerUrl(
      process.env.KANEO_API_URL || "http://localhost:1337",
    );

    return {
      id: integration.id,
      boardId: integration.boardId,
      baseUrl: config.baseUrl,
      repositoryOwner: config.repositoryOwner,
      repositoryName: config.repositoryName,
      maskedAccessToken: maskToken(config.accessToken),
      webhookUrl: `${apiBase.replace(/\/$/, "")}/gitea-integration/webhook/${integration.id}`,
      webhookSecret: includeWebhookSecret ? (config.webhookSecret ?? "") : "",
      branchPattern: config.branchPattern || defaultGiteaConfig.branchPattern,
      commentTaskLinkOnGiteaIssue: config.commentTaskLinkOnGiteaIssue !== false,
      isActive: integration.isActive,
      createdAt: integration.createdAt,
      updatedAt: integration.updatedAt,
    };
  },
);

/** Promise boundary (same signature as before the migration). */
const getGiteaIntegration = (boardId: string, includeWebhookSecret = false) =>
  Effect.runPromise(getGiteaIntegrationEffect(boardId, includeWebhookSecret));

export default getGiteaIntegration;
