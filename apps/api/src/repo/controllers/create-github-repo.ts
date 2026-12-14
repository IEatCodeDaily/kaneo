import { Effect, Result } from "effect";
import { and, eq } from "drizzle-orm";
import { Database } from "../../database/service";
import {
  organizationGithubInstallationTable,
} from "../../database/schema";
import { RepoNotFoundError, RepoOperationError, RepoValidationError } from "../errors";
import { getInstallationOctokit } from "../../plugins/github/utils/github-app";
import { createRepoEffect } from "./create-repo";

export const createGithubRepoEffect = Effect.fn("repo.createGithubRepo")(
  function* ({
    organizationId,
    installationId,
    owner,
    name,
  }: {
    organizationId: string;
    installationId: number;
    owner: string;
    name: string;
  }) {
    const database = yield* Database;
    const connection = yield* database.query((db) =>
      db.query.organizationGithubInstallationTable.findFirst({
        where: and(
          eq(
            organizationGithubInstallationTable.organizationId,
            organizationId,
          ),
          eq(
            organizationGithubInstallationTable.installationId,
            installationId,
          ),
        ),
      }),
    );
    if (!connection) {
      return yield* new RepoValidationError({
        message: "GitHub account is not connected to this organization",
      });
    }

    const octokit = yield* Effect.tryPromise({
      try: () => getInstallationOctokit(installationId),
      catch: (cause) => new RepoOperationError({ cause }),
    });
    const response = yield* Effect.result(
      Effect.tryPromise({
        try: () =>
          octokit.rest.repos.get({ owner, repo: name }),
        catch: (cause) => new RepoOperationError({ cause }),
      }),
    );
    if (Result.isFailure(response)) {
      const status = (response.failure.cause as { status?: number }).status;
      if (status === 404) {
        return yield* new RepoNotFoundError({
          message: "Repository is not available to this GitHub account",
        });
      }
      return yield* response.failure;
    }
    const { data } = response.success;
    return yield* createRepoEffect({
      organizationId,
      provider: "github",
      owner: data.owner.login,
      name: data.name,
      url: data.html_url,
      externalId: String(data.id),
      description: data.description ?? undefined,
      defaultBranch: data.default_branch,
      isPrivate: data.private,
      // Internal execution metadata only; it is never UI-entered or API-exposed.
      config: { installationId },
    });
  },
);

/** Promise boundary (same signature as before the migration). */
const createGithubRepo = (input: {
  organizationId: string;
  installationId: number;
  owner: string;
  name: string;
}) => Effect.runPromise(createGithubRepoEffect(input));

export { createGithubRepo };
