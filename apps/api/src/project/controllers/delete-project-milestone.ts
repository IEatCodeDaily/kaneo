import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import {
  projectMilestoneTable,
  projectTicketTable,
} from "../../database/schema";
import { publishEvent } from "../../events";
import { ProjectNotFoundError } from "../errors";

/**
 * Delete a Project Milestone. Memberships and Tickets are never touched: the
 * assignment is cleared transactionally (a single-column FK also SET NULLs on
 * delete, but we clear explicitly so the invariant never depends on FK nuance)
 * before the milestone row is removed. The typed 404 rides out as a
 * `{ found: false }` flag, so it never throws through the tx callback.
 */
export const deleteProjectMilestoneEffect = Effect.fn(
  "project.deleteMilestone",
)(function* (
  organizationId: string,
  projectId: string,
  milestoneId: string,
) {
  const database = yield* Database;
  const result = yield* database.query((db) =>
    db.transaction(async (tx): Promise<{ found: boolean }> => {
      const [milestone] = await tx
        .select({ id: projectMilestoneTable.id })
        .from(projectMilestoneTable)
        .where(
          and(
            eq(projectMilestoneTable.projectId, projectId),
            eq(projectMilestoneTable.id, milestoneId),
          ),
        )
        .limit(1);
      if (!milestone) {
        return { found: false };
      }

      await tx
        .update(projectTicketTable)
        .set({ projectMilestoneId: null })
        .where(
          and(
            eq(projectTicketTable.projectId, projectId),
            eq(projectTicketTable.projectMilestoneId, milestoneId),
          ),
        );

      await tx
        .delete(projectMilestoneTable)
        .where(
          and(
            eq(projectMilestoneTable.projectId, projectId),
            eq(projectMilestoneTable.id, milestoneId),
          ),
        );

      return { found: true };
    }),
  );

  if (!result.found) {
    return yield* new ProjectNotFoundError({ message: "Project not found" });
  }

  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("project.updated", { organizationId, projectId }),
    ),
  );
  return { ok: true };
});

/** Promise boundary (same signature as before the migration). */
const deleteProjectMilestone = (
  organizationId: string,
  projectId: string,
  milestoneId: string,
) =>
  Effect.runPromise(
    deleteProjectMilestoneEffect(organizationId, projectId, milestoneId),
  );

export default deleteProjectMilestone;
