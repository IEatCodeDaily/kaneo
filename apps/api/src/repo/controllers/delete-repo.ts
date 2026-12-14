import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import { repoTable } from "../../database/schema";
import { RepoOperationError } from "../errors";
import { getRepoEffect } from "./get-repo";

export const deleteRepoEffect = Effect.fn("repo.delete")(function* (
  id: string,
  organizationId: string,
) {
  // Issues and pull requests are removed by the repo_id cascade.
  const existingRepo = yield* getRepoEffect(id, organizationId);

  const database = yield* Database;
  const [deletedRepo] = yield* database.query((db) =>
    db.delete(repoTable).where(eq(repoTable.id, id)).returning(),
  );

  if (!deletedRepo) {
    return yield* new RepoOperationError({
      message: "Failed to delete repo",
    });
  }

  return existingRepo;
});

/** Promise boundary (same signature as before the migration). */
const deleteRepo = (id: string, organizationId: string) =>
  Effect.runPromise(deleteRepoEffect(id, organizationId));

export default deleteRepo;
