import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import { projectTable } from "../../database/schema";
import { publishEvent } from "../../events";
import { findProjectById } from "../project-projection";
import { ProjectNotFoundError, ProjectOperationError } from "../errors";

/**
 * Clears ONLY archivedAt/archivedBy — status (planned/started/completed/
 * canceled) is untouched, keeping lifecycle and archive independent.
 */
export const unarchiveProjectEffect = Effect.fn("project.unarchive")(
  function* (projectId: string, organizationId: string, userId: string) {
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
        .set({ archivedAt: null, archivedBy: null })
        .where(eq(projectTable.id, projectId)),
    );

    const project = yield* Effect.promise(() =>
      findProjectById(organizationId, projectId, userId),
    );
    if (!project) {
      return yield* new ProjectOperationError({
        message: "Failed to load unarchived project",
      });
    }
    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("project.unarchived", { organizationId, projectId }),
      ),
    );
    return project;
  },
);

/** Promise boundary (same signature as before the migration). */
const unarchiveProject = (
  projectId: string,
  organizationId: string,
  userId: string,
) =>
  Effect.runPromise(unarchiveProjectEffect(projectId, organizationId, userId));

export default async function unarchiveProjectController(
  projectId: string,
  organizationId: string,
  userId: string,
) {
  return unarchiveProject(projectId, organizationId, userId);
}
