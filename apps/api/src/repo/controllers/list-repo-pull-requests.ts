import { and, desc, eq, type SQL, sql } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import { repoPullRequestTable } from "../../database/schema";
import { getRepoEffect } from "./get-repo";

type ListRepoPullRequestsOptions = {
  state?: "open" | "closed" | "merged" | "all";
  page?: number;
  limit?: number;
};

export const listRepoPullRequestsEffect = Effect.fn(
  "repo.listRepoPullRequests",
)(function* (
  repoId: string,
  organizationId: string,
  options: ListRepoPullRequestsOptions = {},
) {
  // Scopes the whole query to the caller's organization — throws 404 when the
  // repo belongs to another organization.
  yield* getRepoEffect(repoId, organizationId);
  const database = yield* Database;

  const conditions: SQL[] = [eq(repoPullRequestTable.repoId, repoId)];

  const state = options.state ?? "all";
  if (state !== "all") {
    conditions.push(eq(repoPullRequestTable.state, state));
  }

  const whereClause = and(...conditions);

  const page = options.page && options.page > 0 ? options.page : 1;
  const pageSize =
    options.limit && options.limit > 0 ? Math.min(options.limit, 100) : 50;
  const offset = (page - 1) * pageSize;

  const [pullRequestCount] = yield* database.query((db) =>
    db
      .select({ count: sql<number>`count(*)` })
      .from(repoPullRequestTable)
      .where(whereClause),
  );

  const total = Number(pullRequestCount?.count ?? 0);

  const pullRequests = yield* database.query((db) =>
    db
      .select()
      .from(repoPullRequestTable)
      .where(whereClause)
      .orderBy(desc(repoPullRequestTable.number))
      .limit(pageSize)
      .offset(offset),
  );

  return {
    data: pullRequests,
    pagination: {
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
});

/** Promise boundary (same signature as before the migration). */
const listRepoPullRequests = (
  repoId: string,
  organizationId: string,
  options: ListRepoPullRequestsOptions = {},
) =>
  Effect.runPromise(
    listRepoPullRequestsEffect(repoId, organizationId, options),
  );

export default listRepoPullRequests;
