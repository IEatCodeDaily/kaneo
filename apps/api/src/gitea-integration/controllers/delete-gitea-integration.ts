import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { integrationTable } from "../../database/schema";
import { Database } from "../../database/service";
import { GiteaIntegrationNotFoundError } from "../errors";

export const deleteGiteaIntegrationEffect = Effect.fn(
  "giteaIntegration.delete",
)(function* (boardId: string) {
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
    return yield* new GiteaIntegrationNotFoundError({
      message: "Gitea integration not found",
    });
  }

  yield* database.query((db) =>
    db
      .delete(integrationTable)
      .where(
        and(
          eq(integrationTable.boardId, boardId),
          eq(integrationTable.type, "gitea"),
        ),
      ),
  );

  return { success: true, message: "Gitea integration deleted" };
});

/** Promise boundary (same signature as before the migration). */
const deleteGiteaIntegration = (boardId: string) =>
  Effect.runPromise(deleteGiteaIntegrationEffect(boardId));

export default deleteGiteaIntegration;
