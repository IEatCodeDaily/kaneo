import { and, eq } from "drizzle-orm";
import { Effect, Result } from "effect";
import { integrationTable } from "../../database/schema";
import { Database } from "../../database/service";
import {
  type GiteaConfig,
  validateGiteaConfig,
} from "../../plugins/gitea/config";
import {
  GiteaIntegrationOperationError,
  GiteaIntegrationValidationError,
} from "../errors";
import { getGiteaIntegrationEffect } from "./get-gitea-integration";

export const updateGiteaIntegrationEffect = Effect.fn(
  "giteaIntegration.update",
)(function* ({
  boardId,
  isActive,
  commentTaskLinkOnGiteaIssue,
}: {
  boardId: string;
  isActive?: boolean;
  commentTaskLinkOnGiteaIssue?: boolean;
}) {
  const database = yield* Database;
  const row = yield* database.query((db) =>
    db.query.integrationTable.findFirst({
      where: and(
        eq(integrationTable.boardId, boardId),
        eq(integrationTable.type, "gitea"),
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
      try: () => JSON.parse(row.config) as GiteaConfig,
      catch: (cause) =>
        new GiteaIntegrationOperationError({
          message: "Invalid integration config",
          cause,
        }),
    }),
  );
  if (Result.isFailure(configResult)) {
    return yield* configResult.failure;
  }
  let config = configResult.success;

  if (commentTaskLinkOnGiteaIssue !== undefined) {
    config = {
      ...config,
      commentTaskLinkOnGiteaIssue,
    };
  }

  const validation = yield* Effect.promise(() =>
    Promise.resolve(validateGiteaConfig(config)),
  );
  if (!validation.valid) {
    return yield* new GiteaIntegrationValidationError({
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
          eq(integrationTable.type, "gitea"),
        ),
      ),
  );

  const updated = yield* getGiteaIntegrationEffect(boardId, true);
  if (!updated) {
    return yield* new GiteaIntegrationOperationError({
      message: "Failed to load integration",
    });
  }
  return { ok: true as const, updated };
});

/** Promise boundary (same signature as before the migration). */
const updateGiteaIntegration = (input: {
  boardId: string;
  isActive?: boolean;
  commentTaskLinkOnGiteaIssue?: boolean;
}) => Effect.runPromise(updateGiteaIntegrationEffect(input));

export default updateGiteaIntegration;
