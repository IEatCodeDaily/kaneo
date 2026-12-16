import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { githubIntegrationTable } from "../../database/schema";
import { Database } from "../../database/service";

export const getGithubIntegrationByRepositoryIdEffect = Effect.fn(
  "githubIntegration.byRepositoryId",
)(function* (repositoryOwner: string, repositoryName: string) {
  const database = yield* Database;
  const integration = yield* database.query((db) =>
    db.query.githubIntegrationTable.findFirst({
      where: and(
        eq(githubIntegrationTable.repositoryOwner, repositoryOwner),
        eq(githubIntegrationTable.repositoryName, repositoryName),
      ),
    }),
  );

  return integration;
});

/** Promise boundary (same signature as before the migration). */
const getGithubIntegrationByRepositoryId = (
  repositoryOwner: string,
  repositoryName: string,
) =>
  Effect.runPromise(
    getGithubIntegrationByRepositoryIdEffect(repositoryOwner, repositoryName),
  );

export default getGithubIntegrationByRepositoryId;
