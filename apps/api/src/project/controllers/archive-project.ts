import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { projectTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { ProjectNotFoundError, ProjectOperationError } from "../errors";
import { findProjectById } from "../project-projection";

/**
 * Archive is orthogonal to lifecycle `status`: this touches ONLY
 * archivedAt/archivedBy, exactly like Board's archive endpoint.
 */
export const archiveProjectEffect = Effect.fn("project.archive")(function* (
  projectId: string,
  organizationId: string,
  userId: string,
) {
  const database = yield* Database;
  const [existing] = yield* database.query((db) =>
    db
      .select({ id: projectTable.id })
      .from(projectTable)
      .where(
        and(
          eq(projectTable.id, projectId),
          eq(projectTable.organizationId, organizationId),
        ),
      )
      .limit(1),
  );
  if (!existing) {
    return yield* new ProjectNotFoundError({ message: "Project not found" });
  }

  yield* database.query((db) =>
    db
      .update(projectTable)
      .set({ archivedAt: new Date(), archivedBy: userId })
      .where(eq(projectTable.id, projectId)),
  );

  const project = yield* Effect.promise(() =>
    findProjectById(organizationId, projectId, userId),
  );
  if (!project) {
    return yield* new ProjectOperationError({
      message: "Failed to load archived project",
    });
  }
  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("project.archived", { organizationId, projectId }),
    ),
  );
  return project;
});

/** Promise boundary (same signature as before the migration). */
const archiveProject = (
  projectId: string,
  organizationId: string,
  userId: string,
) => Effect.runPromise(archiveProjectEffect(projectId, organizationId, userId));

export default archiveProject;
