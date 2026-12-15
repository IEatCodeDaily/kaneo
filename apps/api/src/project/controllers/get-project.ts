import { Effect } from "effect";
import { projectInitiative } from "../../initiative/projection";
import { ProjectNotFoundError } from "../errors";
import { findProjectByIdEffect } from "../project-projection";

export const getProjectEffect = Effect.fn("project.get")(function* (
  organizationId: string,
  projectId: string,
  userId: string,
) {
  const project = yield* findProjectByIdEffect(
    organizationId,
    projectId,
    userId,
  );
  if (!project) {
    return yield* new ProjectNotFoundError({ message: "Project not found" });
  }
  // the initiative the project belongs to is the page header's path; null when there is none, or it is not visible
  return {
    ...project,
    initiative: yield* Effect.promise(() =>
      projectInitiative(organizationId, projectId, userId),
    ),
  };
});

/** Promise boundary (same signature as before the migration). */
const getProject = (
  organizationId: string,
  projectId: string,
  userId: string,
) => Effect.runPromise(getProjectEffect(organizationId, projectId, userId));

export default getProject;
