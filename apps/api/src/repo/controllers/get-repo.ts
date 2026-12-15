import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { repoTable } from "../../database/schema";
import { Database } from "../../database/service";
import { RepoNotFoundError } from "../errors";

export const getRepoEffect = Effect.fn("repo.get")(function* (
  id: string,
  organizationId: string,
) {
  const database = yield* Database;
  const [repo] = yield* database.query((db) =>
    db
      .select()
      .from(repoTable)
      .where(
        and(eq(repoTable.id, id), eq(repoTable.organizationId, organizationId)),
      )
      .limit(1),
  );

  if (!repo) {
    return yield* new RepoNotFoundError({
      message:
        "Repo doesn't exist or doesn't belong to the specified organization",
    });
  }

  return repo;
});

/** Promise boundary (same signature as before the migration). */
const getRepo = (id: string, organizationId: string) =>
  Effect.runPromise(getRepoEffect(id, organizationId));

export default getRepo;
