import { and, eq, isNull } from "drizzle-orm";
import { Effect } from "effect";
import { projectMilestoneTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { ProjectNotFoundError } from "../errors";
import { getProjectMilestoneEffect } from "../project-projection";

/**
 * Explicitly complete an open milestone with server time and the current
 * actor. Repeating completion is idempotent and preserves the original
 * attribution/time: the guarded update only fires when completion is null.
 */
export const completeProjectMilestoneEffect = Effect.fn(
  "project.completeMilestone",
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
      .set({ completedAt: new Date(), completedBy: userId })
      .where(
        and(
          eq(projectMilestoneTable.projectId, projectId),
          eq(projectMilestoneTable.id, milestoneId),
          isNull(projectMilestoneTable.completedAt),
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
const completeProjectMilestone = (
  organizationId: string,
  projectId: string,
  milestoneId: string,
  userId: string,
) =>
  Effect.runPromise(
    completeProjectMilestoneEffect(
      organizationId,
      projectId,
      milestoneId,
      userId,
    ),
  );

export default completeProjectMilestone;
