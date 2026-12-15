import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { projectUpdateTable } from "../../database/schema";
import { Database } from "../../database/service";
import { ProjectNotFoundError } from "../errors";
import { listProjectUpdatesEffect } from "../project-update-projection";
import { requireAccessibleProjectEffect } from "./update-guards";

/**
 * List a Project's Updates, newest first. A Project with zero updates returns
 * [] — "No update" is a presentation of zero rows, never 404 and never a
 * sentinel row.
 */
export const listProjectUpdatesControllerEffect = Effect.fn(
  "project.listUpdatesController",
)(function* (options: {
  organizationId: string;
  projectId: string;
  userId: string;
}) {
  yield* requireAccessibleProjectEffect({
    organizationId: options.organizationId,
    projectId: options.projectId,
    userId: options.userId,
  });

  return yield* listProjectUpdatesEffect(
    options.organizationId,
    options.projectId,
  );
});

/** Promise boundary (same signature as before the migration). */
const listProjectUpdatesController = (options: {
  organizationId: string;
  projectId: string;
  userId: string;
}) => Effect.runPromise(listProjectUpdatesControllerEffect(options));

export default listProjectUpdatesController;

/** Shared author-only lookup for update/edit/delete (no-leak 404). */
export const requireAuthoredUpdateEffect = Effect.fn(
  "project.requireAuthoredUpdate",
)(function* (options: {
  organizationId: string;
  projectId: string;
  updateId: string;
  userId: string;
}) {
  const database = yield* Database;
  const [update] = yield* database.query((db) =>
    db
      .select()
      .from(projectUpdateTable)
      .where(
        and(
          eq(projectUpdateTable.id, options.updateId),
          eq(projectUpdateTable.projectId, options.projectId),
          eq(projectUpdateTable.organizationId, options.organizationId),
        ),
      )
      .limit(1),
  );
  if (!update || update.authorId !== options.userId) {
    return yield* new ProjectNotFoundError({
      message: "Project not found",
    });
  }
  return update;
});

/** Promise boundary (same signature as before the migration). */
export const requireAuthoredUpdate = (options: {
  organizationId: string;
  projectId: string;
  updateId: string;
  userId: string;
}) => Effect.runPromise(requireAuthoredUpdateEffect(options));
