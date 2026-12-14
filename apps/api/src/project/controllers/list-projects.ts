import { Effect } from "effect";
import { getResourcePrivileges, privilegeAllows } from "../../resource-access";
import { listProjectsForOrganizationEffect } from "../project-projection";

export const listProjectsEffect = Effect.fn("project.list")(function* (
  organizationId: string,
  userId: string,
  includeArchived = false,
) {
  const projects = yield* listProjectsForOrganizationEffect(
    organizationId,
    includeArchived,
    userId,
  );

  const privileges = yield* Effect.promise(() =>
    getResourcePrivileges({
      organizationId,
      resourceType: "project",
      userId,
      resourceIds: projects.map((project) => project.id),
    }),
  );

  return projects.flatMap((project) => {
    const viewerPrivilege = privileges.get(project.id) ?? "none";
    return privilegeAllows(viewerPrivilege, "view")
      ? [{ ...project, viewerPrivilege }]
      : [];
  });
});

/** Promise boundary (same signature as before the migration). */
const listProjects = (
  organizationId: string,
  userId: string,
  includeArchived = false,
) =>
  Effect.runPromise(
    listProjectsEffect(organizationId, userId, includeArchived),
  );

export default listProjects;
