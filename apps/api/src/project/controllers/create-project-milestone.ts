import { Effect } from "effect";
import { Database } from "../../database/service";
import { projectMilestoneTable } from "../../database/schema";
import { publishEvent } from "../../events";
import { getProjectMilestoneEffect } from "../project-projection";
import { ProjectOperationError } from "../errors";
import {
  parseMilestoneDescriptionEffect,
  parseMilestoneNameEffect,
  parseMilestoneRankEffect,
  parseMilestoneTargetDateEffect,
} from "./milestone-fields";

/**
 * Create an open Project Milestone. Completion fields are never authored here:
 * a new milestone is always open with null completion attribution.
 */
export const createProjectMilestoneEffect = Effect.fn(
  "project.createMilestone",
)(function* (
  organizationId: string,
  projectId: string,
  userId: string,
  input: {
    name: string;
    description?: string | null;
    targetDate?: string | null;
    rank?: number;
  },
) {
  const name = yield* parseMilestoneNameEffect(input.name);
  const description = yield* parseMilestoneDescriptionEffect(input.description);
  const targetDate = yield* parseMilestoneTargetDateEffect(input.targetDate);
  const rank = yield* parseMilestoneRankEffect(input.rank);

  const database = yield* Database;
  const [row] = yield* database.query((db) =>
    db
      .insert(projectMilestoneTable)
      .values({ projectId, name, description, targetDate, rank })
      .returning(),
  );
  if (!row) {
    return yield* new ProjectOperationError({
      message: "Failed to create milestone",
    });
  }

  // Post-commit: refresh Project and Milestone consumers in this organization.
  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("project.updated", { organizationId, projectId }),
    ),
  );

  const milestone = yield* getProjectMilestoneEffect(
    organizationId,
    projectId,
    row.id,
    userId,
  );
  if (!milestone) {
    return yield* new ProjectOperationError({
      message: "Failed to load milestone",
    });
  }
  return milestone;
});

/** Promise boundary (same signature as before the migration). */
const createProjectMilestone = (
  organizationId: string,
  projectId: string,
  userId: string,
  input: {
    name: string;
    description?: string | null;
    targetDate?: string | null;
    rank?: number;
  },
) =>
  Effect.runPromise(
    createProjectMilestoneEffect(organizationId, projectId, userId, input),
  );

export default createProjectMilestone;
