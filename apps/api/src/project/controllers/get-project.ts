import { HTTPException } from "hono/http-exception";
import { projectInitiative } from "../../initiative/projection";
import { findProjectById } from "../project-projection";

async function getProject(
  organizationId: string,
  projectId: string,
  userId: string,
) {
  const project = await findProjectById(organizationId, projectId, userId);
  if (!project) {
    throw new HTTPException(404, { message: "Project not found" });
  }
  // the initiative the project belongs to is the page header's path; null when there is none, or it is not visible
  return {
    ...project,
    initiative: await projectInitiative(organizationId, projectId, userId),
  };
}

export default getProject;
