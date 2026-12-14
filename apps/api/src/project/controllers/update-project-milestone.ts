import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { projectMilestoneTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { ProjectNotFoundError } from "../errors";
import { getProjectMilestoneEffect } from "../project-projection";
import {
  parseMilestoneDescriptionEffect,
  parseMilestoneNameEffect,
  parseMilestoneRankEffect,
  parseMilestoneTargetDateEffect,
} from "./milestone-fields";

/**
 * Update mutable metadata/order only. Omitted optional fields retain their
 * values; explicit null clears description/target date. Completion attribution
 * is never authored through generic update.
 */
export const updateProjectMilestoneEffect = Effect.fn(
  "project.updateMilestone",
)(function* (
  organizationId: string,
  projectId: string,
  milestoneId: string,
  userId: string,
  input: {
    name: string;
    description?: string | null;
    targetDate?: string | null;
    rank: number;
  },
) {
  const name = yield* parseMilestoneNameEffect(input.name);
  const rank = yield* parseMilestoneRankEffect(input.rank);

  const set: {
    name: string;
    rank: number;
    description?: string | null;
    targetDate?: string | null;
  } = { name, rank };
  if (input.description !== undefined) {
    set.description = yield* parseMilestoneDescriptionEffect(input.description);
  }
  if (input.targetDate !== undefined) {
    set.targetDate = yield* parseMilestoneTargetDateEffect(input.targetDate);
  }

  const database = yield* Database;
  const [updated] = yield* database.query((db) =>
    db
      .update(projectMilestoneTable)
      .set(set)
      .where(
        and(
          eq(projectMilestoneTable.projectId, projectId),
          eq(projectMilestoneTable.id, milestoneId),
        ),
      )
      .returning({ id: projectMilestoneTable.id }),
  );
  if (!updated) {
    return yield* new ProjectNotFoundError({ message: "Project not found" });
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
const updateProjectMilestone = (
  organizationId: string,
  projectId: string,
  milestoneId: string,
  userId: string,
  input: {
    name: string;
    description?: string | null;
    targetDate?: string | null;
    rank: number;
  },
) =>
  Effect.runPromise(
    updateProjectMilestoneEffect(
      organizationId,
      projectId,
      milestoneId,
      userId,
      input,
    ),
  );

export default updateProjectMilestone;
