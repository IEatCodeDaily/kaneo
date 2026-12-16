import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { integrationTable } from "../../database/schema";
import { Database } from "../../database/service";
import { GitHubIntegrationNotFoundError } from "../errors";

export const deleteGithubIntegrationEffect = Effect.fn(
  "githubIntegration.delete",
)(function* (boardId: string) {
  const database = yield* Database;
  const existingIntegration = yield* database.query((db) =>
    db.query.integrationTable.findFirst({
      where: and(
        eq(integrationTable.boardId, boardId),
        eq(integrationTable.type, "github"),
      ),
    }),
  );

  if (!existingIntegration) {
    return yield* new GitHubIntegrationNotFoundError({
      message: "GitHub integration not found",
    });
  }

  yield* database.query((db) =>
    db
      .delete(integrationTable)
      .where(
        and(
          eq(integrationTable.boardId, boardId),
          eq(integrationTable.type, "github"),
        ),
      ),
  );

  return { success: true, message: "GitHub integration deleted" };
});

/** Promise boundary (same signature as before the migration). */
const deleteGithubIntegration = (boardId: string) =>
  Effect.runPromise(deleteGithubIntegrationEffect(boardId));

export default deleteGithubIntegration;
