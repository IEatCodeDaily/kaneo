import { and, eq, isNotNull } from "drizzle-orm";
import { Effect } from "effect";
import { projectMilestoneTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { ProjectNotFoundError } from "../errors";
import { getProjectMilestoneEffect } from "../project-projection";

/**
 * Reopen a completed milestone by clearing both completion fields. Repeating
 * reopen is idempotent: the guarded update only fires when completion is set.
 */
export const reopenProjectMilestoneEffect = Effect.fn(
  "project.reopenMilestone",
)(function* (
  organizationId: string,
  projectId: string,
  milestoneId: string,
  userId: string,
) {
  const database = yield* Database;
  const [updated] = yield* database.query((db) =>
    db
      .update(projectMilestoneTable)
      .set({ completedAt: null, completedBy: null })
      .where(
        and(
          eq(projectMilestoneTable.projectId, projectId),
          eq(projectMilestoneTable.id, milestoneId),
          isNotNull(projectMilestoneTable.completedAt),
        ),
      )
      .returning({ id: projectMilestoneTable.id }),
  );

  if (!updated) {
    const [existing] = yield* database.query((db) =>
      db
        .select({ id: projectMilestoneTable.id })
        .from(projectMilestoneTable)
        .where(
          and(
            eq(projectMilestoneTable.projectId, projectId),
            eq(projectMilestoneTable.id, milestoneId),
          ),
        )
        .limit(1),
    );
    if (!existing) {
      return yield* new ProjectNotFoundError({ message: "Project not found" });
    }
  }

  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("project.updated", { organizationId, projectId }),
    ),
  );

  const milestone = yield* getProjectMilestoneEffect(
    organizationId,
    projectId,
    milestoneId,
    userId,
  );
  if (!milestone) {
    return yield* new ProjectNotFoundError({ message: "Project not found" });
  }
  return milestone;
});

/** Promise boundary (same signature as before the migration). */
const reopenProjectMilestone = (
  organizationId: string,
  projectId: string,
  milestoneId: string,
  userId: string,
) =>
  Effect.runPromise(
    reopenProjectMilestoneEffect(
      organizationId,
      projectId,
      milestoneId,
      userId,
    ),
  );

export default reopenProjectMilestone;
