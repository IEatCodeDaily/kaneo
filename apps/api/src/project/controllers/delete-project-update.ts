import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import { projectUpdateTable } from "../../database/schema";
import { publishEvent } from "../../events";
import { requireAuthoredUpdateEffect } from "./list-project-updates";
import {
  requireAccessibleProjectEffect,
  requireCurrentOrganizationMemberEffect,
} from "./update-guards";

/**
 * Author-only hard delete — no tombstone. The next-newest Update becomes the
 * latest health; with zero rows left the Project renders "No update" again.
 */
export const deleteProjectUpdateControllerEffect = Effect.fn(
  "project.deleteUpdate",
)(function* (options: {
  organizationId: string;
  projectId: string;
  updateId: string;
  userId: string;
}) {
  yield* requireCurrentOrganizationMemberEffect({
    organizationId: options.organizationId,
    userId: options.userId,
  });
  yield* requireAccessibleProjectEffect({
    organizationId: options.organizationId,
    projectId: options.projectId,
    userId: options.userId,
    edit: true,
  });

  const existing = yield* requireAuthoredUpdateEffect(options);

  const database = yield* Database;
  yield* database.query((db) =>
    db
      .delete(projectUpdateTable)
      .where(eq(projectUpdateTable.id, existing.id)),
  );

  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("project-update.deleted", {
        organizationId: existing.organizationId,
        projectId: existing.projectId,
        updateId: existing.id,
        health: existing.health,
      }),
    ),
  );

  return { success: true };
});

/** Promise boundary (same signature as before the migration). */
const deleteProjectUpdateController = (options: {
  organizationId: string;
  projectId: string;
  updateId: string;
  userId: string;
}) => Effect.runPromise(deleteProjectUpdateControllerEffect(options));

export default deleteProjectUpdateController;
