import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { repoPullRequestTable } from "../../database/schema";
import { Database } from "../../database/service";
import { RepoItemNotFoundError } from "../errors";
import { getRepoItemTaskLinksEffect } from "./repo-task-links";

export const getRepoPullRequestEffect = Effect.fn("repo.getRepoPullRequest")(
  function* (repoId: string, number: number, organizationId?: string) {
    const database = yield* Database;
    const pullRequest = yield* database.query((db) =>
      db.query.repoPullRequestTable.findFirst({
        where: and(
          eq(repoPullRequestTable.repoId, repoId),
          eq(repoPullRequestTable.number, number),
        ),
      }),
    );
    if (!pullRequest) {
      return yield* new RepoItemNotFoundError({
        message: "Pull request not found",
      });
    }
    return {
      ...pullRequest,
      taskLinks: organizationId
        ? yield* getRepoItemTaskLinksEffect(
            repoId,
            number,
            "pullRequest",
            organizationId,
          )
        : [],
    };
  },
);

/** Promise boundary (same signature as before the migration). */
const getRepoPullRequest = (
  repoId: string,
  number: number,
  organizationId?: string,
) =>
  Effect.runPromise(getRepoPullRequestEffect(repoId, number, organizationId));

export { getRepoPullRequest };
