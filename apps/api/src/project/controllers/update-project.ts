import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { projectTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { ProjectNotFoundError, ProjectOperationError } from "../errors";
import { findProjectByIdEffect } from "../project-projection";
import { validateProjectLeadsEffect } from "../validate-project-leads";
import {
  assertValidProjectPriorityEffect,
  assertValidProjectStatusEffect,
} from "./create-project";

export type UpdateProjectInput = {
  organizationId: string;
  updatedBy: string;
  name: string;
  summary: string;
  status: string;
  priority: string | null;
  icon: string | null;
  color: string | null;
  description: string | null;
  successCriteria: string | null;
  leadUserId: string;
  leadTeamId: string | null;
  startDate: string | null;
  targetDate: string | null;
  orgPrivilege: "none" | "view" | "edit" | "manage" | null;
};

export const updateProjectEffect = Effect.fn("project.update")(function* (
  projectId: string,
  input: UpdateProjectInput,
) {
  yield* assertValidProjectStatusEffect(input.status);
  yield* assertValidProjectPriorityEffect(input.priority);

  yield* validateProjectLeadsEffect({
    organizationId: input.organizationId,
    leadUserId: input.leadUserId,
    leadTeamId: input.leadTeamId,
  });

  const database = yield* Database;
  const [existing] = yield* database.query((db) =>
    db
      .select({ id: projectTable.id })
      .from(projectTable)
      .where(
        and(
          eq(projectTable.id, projectId),
          eq(projectTable.organizationId, input.organizationId),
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
      .set({
        name: input.name,
        summary: input.summary,
        status: input.status as
          | "planned"
          | "started"
          | "completed"
          | "canceled",
        priority: input.priority,
        icon: input.icon,
        color: input.color,
        description: input.description,
        successCriteria: input.successCriteria,
        leadUserId: input.leadUserId,
        leadTeamId: input.leadTeamId,
        startDate: input.startDate,
        targetDate: input.targetDate,
        orgPrivilege: input.orgPrivilege,
      })
      .where(eq(projectTable.id, projectId)),
  );

  const project = yield* findProjectByIdEffect(
    input.organizationId,
    projectId,
    input.updatedBy,
  );
  if (!project) {
    return yield* new ProjectOperationError({
      message: "Failed to load updated project",
    });
  }
  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("project.updated", {
        organizationId: input.organizationId,
        projectId,
      }),
    ),
  );
  return project;
});

/** Promise boundary (same signature as before the migration). */
const updateProject = (projectId: string, input: UpdateProjectInput) =>
  Effect.runPromise(updateProjectEffect(projectId, input));

export default updateProject;
