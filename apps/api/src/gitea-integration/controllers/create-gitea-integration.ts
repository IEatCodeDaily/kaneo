import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { Effect, Result } from "effect";
import { boardTable, integrationTable } from "../../database/schema";
import { Database } from "../../database/service";
import {
  type GiteaConfig,
  getDefaultGiteaConfig,
  normalizeGiteaBaseUrl,
  validateGiteaConfig,
} from "../../plugins/gitea/config";
import {
  createGiteaClient,
  GiteaApiError,
  verifyGiteaToken,
} from "../../plugins/gitea/utils/gitea-api";
import {
  BoardNotFoundError,
  GiteaIntegrationConflictError,
  GiteaIntegrationForbiddenError,
  GiteaIntegrationNotFoundError,
  GiteaIntegrationOperationError,
  GiteaIntegrationUnauthorizedError,
  GiteaIntegrationValidationError,
} from "../errors";

export const createGiteaIntegrationEffect = Effect.fn(
  "giteaIntegration.create",
)(function* ({
  boardId,
  baseUrl,
  accessToken,
  repositoryOwner,
  repositoryName,
}: {
  boardId: string;
  baseUrl: string;
  accessToken: string | undefined;
  repositoryOwner: string;
  repositoryName: string;
}) {
  const database = yield* Database;
  const board = yield* database.query((db) =>
    db.query.boardTable.findFirst({
      where: eq(boardTable.id, boardId),
    }),
  );

  if (!board) {
    return yield* new BoardNotFoundError({ message: "Board not found" });
  }

  const normalizedBase = normalizeGiteaBaseUrl(baseUrl);

  const existingIntegration = yield* database.query((db) =>
    db.query.integrationTable.findFirst({
      where: and(
        eq(integrationTable.boardId, boardId),
        eq(integrationTable.type, "gitea"),
      ),
    }),
  );

  let resolvedToken = accessToken?.trim() ?? "";
  if (!resolvedToken && existingIntegration) {
    try {
      const prev = JSON.parse(existingIntegration.config) as GiteaConfig;
      resolvedToken = prev.accessToken;
    } catch (error) {
      console.warn("Failed to parse existing Gitea integration config", {
        integrationId: existingIntegration.id,
        error,
      });
    }
  }

  if (!resolvedToken) {
    return yield* new GiteaIntegrationValidationError({
      message: "Personal access token is required",
    });
  }

  // One verification window over token check + repo lookup, exactly the
  // pre-migration try: GiteaApiError maps to its status (401/403/404) or 400;
  // anything else keeps the raw-rethrow face via the typed 500.
  const bootstrap = yield* Effect.result(
    Effect.gen(function* () {
      yield* Effect.tryPromise({
        try: () => verifyGiteaToken(normalizedBase, resolvedToken),
        catch: (cause) => new GiteaIntegrationOperationError({ cause }),
      });

      const client = createGiteaClient({
        baseUrl: normalizedBase,
        accessToken: resolvedToken,
      });
      yield* Effect.tryPromise({
        try: () => client.getRepo(repositoryOwner, repositoryName),
        catch: (cause) => new GiteaIntegrationOperationError({ cause }),
      });
    }),
  );
  if (Result.isFailure(bootstrap)) {
    const error = bootstrap.failure.cause;
    if (error instanceof GiteaApiError) {
      const status =
        error.status === 401 || error.status === 403 || error.status === 404
          ? error.status
          : 400;
      if (status === 401) {
        return yield* new GiteaIntegrationUnauthorizedError({
          message: error.message,
        });
      }
      if (status === 403) {
        return yield* new GiteaIntegrationForbiddenError({
          message: error.message,
        });
      }
      if (status === 404) {
        return yield* new GiteaIntegrationNotFoundError({
          message: error.message,
        });
      }
      return yield* new GiteaIntegrationValidationError({
        message: error.message,
      });
    }
    return yield* new GiteaIntegrationOperationError({ cause: error });
  }

  const allGitea = yield* database.query((db) =>
    db.query.integrationTable.findMany({
      where: eq(integrationTable.type, "gitea"),
    }),
  );

  for (const integration of allGitea) {
    if (integration.boardId === boardId) {
      continue;
    }
    if (!integration.isActive) {
      continue;
    }
    let cfg: {
      baseUrl?: string;
      repositoryOwner?: string;
      repositoryName?: string;
    };
    try {
      cfg = JSON.parse(integration.config);
    } catch (error) {
      console.warn(
        "Skipping invalid Gitea integration config during conflict check",
        {
          integrationId: integration.id,
          error,
        },
      );
      continue;
    }
    if (
      normalizeGiteaBaseUrl(cfg.baseUrl ?? "") === normalizedBase &&
      cfg.repositoryOwner === repositoryOwner &&
      cfg.repositoryName === repositoryName
    ) {
      return yield* new GiteaIntegrationConflictError({
        message: `Repository ${repositoryOwner}/${repositoryName} on this Gitea instance is already linked to another board`,
      });
    }
  }

  let webhookSecret = randomBytes(24).toString("hex");
  if (existingIntegration) {
    try {
      const previousConfig = JSON.parse(
        existingIntegration.config,
      ) as GiteaConfig;
      webhookSecret = previousConfig.webhookSecret ?? webhookSecret;
    } catch (error) {
      console.warn("Failed to parse existing Gitea config for webhook secret", {
        integrationId: existingIntegration.id,
        error,
      });
    }
  }

  const config: GiteaConfig = getDefaultGiteaConfig(
    normalizedBase,
    resolvedToken,
    repositoryOwner,
    repositoryName,
    webhookSecret,
  );

  const validation = yield* Effect.promise(() =>
    Promise.resolve(validateGiteaConfig(config)),
  );
  if (!validation.valid) {
    return yield* new GiteaIntegrationValidationError({
      message: validation.errors?.join(", ") ?? "Invalid config",
    });
  }

  if (existingIntegration) {
    const [updated] = yield* database.query((db) =>
      db
        .update(integrationTable)
        .set({
          config: JSON.stringify(config),
          isActive: true,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(integrationTable.boardId, boardId),
            eq(integrationTable.type, "gitea"),
          ),
        )
        .returning(),
    );

    if (!updated) {
      return yield* new GiteaIntegrationOperationError({
        message: "Failed to update Gitea integration",
      });
    }

    return {
      id: updated.id,
      boardId: updated.boardId,
      baseUrl: normalizedBase,
      repositoryOwner,
      repositoryName,
      webhookSecret,
      isActive: updated.isActive,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
    };
  }

  const [newIntegration] = yield* database.query((db) =>
    db
      .insert(integrationTable)
      .values({
        boardId,
        type: "gitea",
        config: JSON.stringify(config),
        isActive: true,
      })
      .returning(),
  );

  if (!newIntegration) {
    return yield* new GiteaIntegrationOperationError({
      message: "Failed to create Gitea integration",
    });
  }

  return {
    id: newIntegration.id,
    boardId: newIntegration.boardId,
    baseUrl: normalizedBase,
    repositoryOwner,
    repositoryName,
    webhookSecret,
    isActive: newIntegration.isActive,
    createdAt: newIntegration.createdAt,
    updatedAt: newIntegration.updatedAt,
  };
});

/** Promise boundary (same signature as before the migration). */
const createGiteaIntegration = (input: {
  boardId: string;
  baseUrl: string;
  accessToken: string | undefined;
  repositoryOwner: string;
  repositoryName: string;
}) => Effect.runPromise(createGiteaIntegrationEffect(input));

export default createGiteaIntegration;
