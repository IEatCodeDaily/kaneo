import { getResourcePrivileges, privilegeAllows } from "../../resource-access";
import { listProjectsForOrganization } from "../project-projection";

async function listProjects(
  organizationId: string,
  userId: string,
  includeArchived = false,
) {
  const projects = await listProjectsForOrganization(
    organizationId,
    includeArchived,
    userId,
  );

  const privileges = await getResourcePrivileges({
    organizationId,
    resourceType: "project",
    userId,
    resourceIds: projects.map((project) => project.id),
  });

  return projects.flatMap((project) => {
    const viewerPrivilege = privileges.get(project.id) ?? "none";
    return privilegeAllows(viewerPrivilege, "view")
      ? [{ ...project, viewerPrivilege }]
      : [];
  });
}

export default listProjects;
