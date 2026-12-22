import { and, eq } from "drizzle-orm";
import { Effect, Result } from "effect";
import {
  boardTable,
  integrationTable,
  organizationGithubInstallationTable,
} from "../../database/schema";
import { Database } from "../../database/service";
import { defaultGitHubConfig } from "../../plugins/github/config";
import { getGithubApp } from "../../plugins/github/utils/github-app";
import {
  BoardNotFoundError,
  GitHubIntegrationConflictError,
  GitHubIntegrationOperationError,
  GitHubIntegrationValidationError,
} from "../errors";

export const createGithubIntegrationEffect = Effect.fn(
  "githubIntegration.create",
)(function* ({
  boardId,
  repositoryOwner,
  repositoryName,
}: {
  boardId: string;
  repositoryOwner: string;
  repositoryName: string;
}) {
  const githubApp = getGithubApp();

  if (!githubApp) {
    return yield* new GitHubIntegrationOperationError({
      message: "GitHub app not configured",
    });
  }

  const database = yield* Database;
  const board = yield* database.query((db) =>
    db.query.boardTable.findFirst({
      where: eq(boardTable.id, boardId),
    }),
  );

  if (!board) {
    return yield* new BoardNotFoundError({ message: "Board not found" });
  }

  let installationId: number | null = null;
  const installationResult = yield* Effect.result(
    Effect.tryPromise({
      try: () =>
        githubApp.octokit.rest.apps.getRepoInstallation({
          owner: repositoryOwner,
          repo: repositoryName,
        }),
      catch: (cause) => new GitHubIntegrationOperationError({ cause }),
    }),
  );
  if (Result.isSuccess(installationResult)) {
    installationId = installationResult.success.data.id;
  } else {
    console.warn(
      "Could not get installation ID for repository:",
      installationResult.failure.cause,
    );
  }

  // The app finds any repository whose account installed it, so the account
  // must also be connected to this board's organization.
  const connection =
    installationId === null
      ? undefined
      : yield* database.query((db) =>
          db.query.organizationGithubInstallationTable.findFirst({
            where: and(
              eq(
                organizationGithubInstallationTable.organizationId,
                board.organizationId,
              ),
              eq(
                organizationGithubInstallationTable.installationId,
                installationId,
              ),
            ),
          }),
        );
  if (!connection) {
    return yield* new GitHubIntegrationValidationError({
      message:
        "This repository's GitHub account is not connected to this organization. Connect it in the organization's settings first.",
    });
  }

  const allGitHubIntegrations = yield* database.query((db) =>
    db.query.integrationTable.findMany({
      where: eq(integrationTable.type, "github"),
    }),
  );

  for (const integration of allGitHubIntegrations) {
    if (integration.boardId === boardId) {
      continue;
    }

    // Parse outside the raise path: a bad stored config skips the candidate
    // (pre-migration the throw-and-recatch dance did exactly this).
    let config: {
      repositoryOwner?: string;
      repositoryName?: string;
    };
    try {
      config = JSON.parse(integration.config);
    } catch {
      continue;
    }
    if (
      config.repositoryOwner === repositoryOwner &&
      config.repositoryName === repositoryName
    ) {
      return yield* new GitHubIntegrationConflictError({
        message: `Repository ${repositoryOwner}/${repositoryName} is already linked to another board`,
      });
    }
  }

  const existingIntegration = yield* database.query((db) =>
    db.query.integrationTable.findFirst({
      where: and(
        eq(integrationTable.boardId, boardId),
        eq(integrationTable.type, "github"),
      ),
    }),
  );

  const config = {
    repositoryOwner,
    repositoryName,
    installationId,
    ...defaultGitHubConfig,
  };

  if (existingIntegration) {
    const [updatedIntegration] = yield* database.query((db) =>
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
            eq(integrationTable.type, "github"),
          ),
        )
        .returning(),
    );

    return {
      id: updatedIntegration?.id,
      boardId: updatedIntegration?.boardId,
      repositoryOwner,
      repositoryName,
      installationId,
      isActive: updatedIntegration?.isActive,
      createdAt: updatedIntegration?.createdAt,
      updatedAt: updatedIntegration?.updatedAt,
    };
  }

  const [newIntegration] = yield* database.query((db) =>
    db
      .insert(integrationTable)
      .values({
        boardId,
        type: "github",
        config: JSON.stringify(config),
        isActive: true,
      })
      .returning(),
  );

  return {
    id: newIntegration?.id,
    boardId: newIntegration?.boardId,
    repositoryOwner,
    repositoryName,
    installationId,
    isActive: newIntegration?.isActive,
    createdAt: newIntegration?.createdAt,
    updatedAt: newIntegration?.updatedAt,
  };
});

/** Promise boundary (same signature as before the migration). */
const createGithubIntegration = (input: {
  boardId: string;
  repositoryOwner: string;
  repositoryName: string;
}) => Effect.runPromise(createGithubIntegrationEffect(input));

export default createGithubIntegration;
